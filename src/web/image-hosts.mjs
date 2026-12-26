import { assert, safePath, httpsURL } from '../validation.mjs'
import { validateDestination, fileEntry, treeSha, validSha } from '../publishers/github-shared.mjs'
import { encode64 } from './vault.mjs'

export const maxImageBytes = 10 * 1024 * 1024
export const placeholder = 'https://onepost.invalid/assets/'
export const refs = (text) => [
  ...new Set(
    text.match(/https:\/\/onepost\.invalid\/assets\/[a-f0-9]{64}\.(?:png|jpg|webp|gif)\b/g) || [],
  ),
]
export const fileName = (ref) => ref.slice(placeholder.length)
export async function fingerprint(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}

export function publicURL(value) {
  assert(
    typeof value === 'string' &&
      value.length <= 1800 &&
      /^https:\/\//i.test(value) &&
      httpsURL(value) &&
      !/[\s<>\x00-\x1f\\()"'`]/.test(value) &&
      !/github_pat_|gh[pousr]_|onepost\.invalid/i.test(value),
    '需要可直接引用的 HTTPS 图片地址，不能包含凭证、空格或括号',
  )
  const url = new URL(value)
  assert(url.hostname && !url.hostname.endsWith('.invalid'), '无法使用此图床地址')
  return url.href
}
function endpoint(value) {
  const url = publicURL(value)
  assert(!/[?#]/.test(url), '请去掉地址内的参数和片段，密钥请放在令牌栏')
  return url
}

export function settings(options) {
  const { kind, base, repo, dir, auth, field, property } = options
  if (kind === 'github') {
    const folder = safePath(dir)
    assert(/^[a-z0-9_/-]{1,110}$/i.test(folder), '仓库目录仅限英文字母、数字、下划线、短横线和斜杠')
    return { kind, repo, dir: folder, base: base ? endpoint(base).replace(/\/+$/, '') : '' }
  }
  // Keep PicMoor's original provider ID for existing encrypted profiles.
  assert(['imgbed', 'custom'].includes(kind), '请选择图床')
  const url = endpoint(base)
  if (kind === 'imgbed') return { kind, base: url.replace(/\/+$/, '') }
  assert(['Bearer', 'X-Auth-Token', 'none'].includes(auth), '不支持的鉴权方式')
  assert(
    /^[a-zA-Z][\w-]{0,59}$/.test(field) &&
      /^[a-zA-Z][\w-]{0,59}(?:\.[\w-]{1,60}){0,6}$/.test(property),
    '请检查文件字段和返回地址字段，如 file 和 data.url',
  )
  return { kind, base: url, auth, field, property }
}
export async function postImage(config, secret, item) {
  const { kind, base, auth = 'X-Auth-Token', field = 'file', property = 'url' } = settings(config)
  assert(kind === 'imgbed' || kind === 'custom', '非法图床')
  assert(item || kind === 'imgbed', '自定义接口仅在确认上传时请求')
  const headers = {}
  if (auth !== 'none') {
    assert(
      /^[\x21-\x7e]{1,1024}$/.test(secret || '') && !/github_pat_|gh[pousr]_/i.test(secret),
      '请填写图床专用令牌，不能使用 GitHub 令牌',
    )
    if (auth === 'Bearer') headers.Authorization = 'Bearer ' + secret
    else headers['X-Auth-Token'] = secret
  }
  const path = kind === 'imgbed' ? base + (item ? '/api/upload' : '/api/upload/info') : base
  let body
  if (item) {
    body = new FormData()
    body.append(field, item.blob, fileName(item.ref))
  }
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), 60000)
  try {
    let res
    try {
      res = await fetch(path, {
        method: item ? 'POST' : 'GET',
        headers,
        body,
        signal: abort.signal,
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      })
    } catch {
      throw Error('无法连接图床。请检查 HTTPS、跨域允许来源、重定向和网络。')
    }
    assert(
      res.ok,
      {
        401: '请检查图床上传令牌',
        403: '图床拒绝访问，请检查令牌和允许来源',
        413: '图片超过服务端大小限制',
        415: '图床不支持这种格式',
      }[res.status] || '图床请求失败（' + res.status + '）',
    )
    const json = await res.json().catch(() => {
      throw Error('图床未返回 JSON')
    })
    if (!item) {
      const publicBase = endpoint(json?.baseURL).replace(/\/+$/, '')
      assert(!publicBase.includes(secret), '请不要把密钥写入图床公开地址')
      assert(
        Array.isArray(json.allowedTypes) && Number.isInteger(json.maxSizeMB) && json.maxSizeMB > 0,
        '图床接口不兼容，请升级 PicMoor',
      )
      return {
        publicBase,
        references: json.references === true,
        limit: json.maxSizeMB,
        types: json.allowedTypes,
      }
    }
    let value = json
    for (const key of property.split('.')) {
      assert(value && Object.hasOwn(value, key), '图床响应缺少 ' + property)
      value = value[key]
    }
    const url = publicURL(value)
    if (secret) {
      let decoded
      try {
        decoded = decodeURIComponent(url)
      } catch {
        throw Error('图片地址编码无效')
      }
      assert(
        !url.includes(secret) && !decoded.includes(secret),
        '图床返回地址含上传令牌，已拒绝插入',
      )
    }
    if (kind === 'imgbed')
      assert(
        url.startsWith(config.publicBase + '/'),
        '图床返回的图片域名或路径已变更，请重新检查连接',
      )
    return url
  } finally {
    clearTimeout(timer)
  }
}

// Use the GitHub session's fixed API origin. Never forward its credential to the CDN.
export function githubImages(api, inspect, login) {
  async function check(config) {
    const options = settings(config)
    assert(options.kind === 'github', '请先配置 GitHub 图床')
    const info = await inspect(options.repo, 'public')
    assert(
      info.repo.split('/')[0].toLowerCase() === login.toLowerCase(),
      '请使用自己账号下的公开图片仓库',
    )
    validateDestination({ repo: info.repo, visibility: 'public', branch: info.branch })
    const root = 'repos/' + info.repo
    const tip = await api(root + '/branches/' + encodeURIComponent(info.branch))
    const tree = treeSha(tip, info.branch)
    return { target: { ...options, ...info }, root, tree, commit: tip.commit.sha }
  }
  async function upload(config, item) {
    const { target, root, tree, commit } = await check(config)
    assert(
      target.id === config.id && target.branch === config.branch,
      '图片仓库或默认分支已变化，请重新检查连接',
    )
    const path = safePath(target.dir + '/' + fileName(item.ref))
    const data = encode64(new Uint8Array(await item.blob.arrayBuffer()))
    const entry = fileEntry(
      await api(root + '/git/trees/' + tree + '?recursive=1'),
      path,
      maxImageBytes,
    )
    let revision = commit
    if (entry) {
      assert(entry.size === item.blob.size, '同名文件内容不同，已阻止覆盖')
      const blob = await api(root + '/git/blobs/' + entry.sha)
      assert(
        blob.sha === entry.sha &&
          blob.encoding === 'base64' &&
          blob.content?.replace(/\s/g, '') === data,
        '同名文件内容不同，已阻止覆盖',
      )
    } else {
      const result = await api(root + '/contents/' + path, {
        branch: target.branch,
        message: 'Add image via OnePost',
        content: data,
      })
      assert(
        validSha(result.commit?.sha) &&
          result.content?.path === path &&
          validSha(result.content.sha),
        '图片提交结果待确认，请检查仓库后重试',
      )
      revision = result.commit.sha
    }
    return publicURL(
      (target.base || 'https://raw.githubusercontent.com/' + target.repo + '/' + revision) +
        '/' +
        path,
    )
  }
  return { inspectImages: check, check: async (config) => (await check(config)).target, upload }
}
