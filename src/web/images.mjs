import { referenceUpdates, writeReferences } from './references.mjs'
import { zipSync, strToU8 } from 'fflate'
import { assert } from '../validation.mjs'
import { encode64, decode64, unseal } from './vault.mjs'
import { attachment } from './device.mjs'
import {
  placeholder,
  refs,
  fileName,
  settings,
  fingerprint,
  postImage,
  publicURL,
  maxImageBytes,
} from './image-hosts.mjs'

const configKey = 'onepost.images.v1'
const formats = { jpg: 'jpeg', png: 'png', webp: 'webp', gif: 'gif' }

async function readImage(file) {
  assert(file.size && file.size <= maxImageBytes, '每张图片上限 10 MiB')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const magic = String.fromCharCode(...bytes.slice(0, 12))
  const ext = magic.startsWith('\x89PNG\r\n\x1a\n')
    ? 'png'
    : magic.startsWith('\xff\xd8\xff')
      ? 'jpg'
      : /^GIF8[79]a/.test(magic)
        ? 'gif'
        : magic.startsWith('RIFF') && magic.endsWith('WEBP')
          ? 'webp'
          : null
  assert(ext, '请选择 PNG、JPEG、WebP 或 GIF 图片')
  const blob = new Blob([bytes], { type: 'image/' + formats[ext] })
  const img = new Image()
  const preview = URL.createObjectURL(blob)
  try {
    await new Promise((resolve, reject) => {
      img.onload = resolve
      img.onerror = () => reject(Error('图片文件已损坏或无法预览'))
      img.src = preview
    })
    assert(img.naturalWidth * img.naturalHeight <= 50000000, '图片像素超过 5000 万，请先缩小')
    const ref = placeholder + (await fingerprint(bytes)) + '.' + ext
    return { ref, blob, bytes, ext, preview, links: new Map() }
  } catch (e) {
    URL.revokeObjectURL(preview)
    throw e
  }
}

export function imageUI({
  $,
  el,
  button,
  account,
  source,
  edited,
  update,
  showError,
  download,
  repositoryName,
}) {
  const dialog = $('media'),
    form = $('mediaForm'),
    tray = new Map(),
    loading = new Map(),
    failures = new Map()
  let loadingQueue = Promise.resolve()
  const current = () => refs(source.value)
  const pending = () => current().length
  let host,
    secret = '',
    changed = false,
    busy = false,
    key,
    reading = false
  const say = (message = '', error = false) => {
    $('mediaStatus').textContent = message
    $('mediaStatus').classList.toggle('error', error)
  }
  const kind = () => $('hostKind').value
  const needsToken = () =>
    kind() === 'imgbed' || (kind() === 'custom' && $('mediaAuth').value !== 'none')
  const ready = () =>
    host && !changed && (host.kind === 'github' ? account.session : !needsToken() || secret)
  function target() {
    return !host
      ? '尚未配置图床'
      : host.kind === 'github'
        ? host.repo + ' / ' + host.branch + ' / ' + host.dir
        : host.base
  }
  function toggle() {
    const git = kind() === 'github',
      custom = kind() === 'custom'
    $('mediaGithub').hidden = !git
    $('mediaOther').hidden = git
    $('mediaCustom').hidden = !custom
    $('mediaEndpointLabel').textContent = custom ? '完整上传接口地址' : 'PicMoor 服务根地址'
    $('mediaCors').textContent =
      '请允许来源 ' + (location.origin === 'null' ? '（请改用 HTTPS 在线版）' : location.origin)
    $('mediaSecretLabel').hidden = !needsToken()
    $('mediaRememberLabel').hidden = !needsToken() || !key
    $('mediaSecretNote').hidden = !needsToken() || !!key
    $('hostSave').textContent = custom
      ? '保存配置'
      : git && !account.session
        ? '连接 GitHub'
        : '检查并保存'
    $('hostForget').hidden = !host
    const admin = $('mediaAdmin')
    admin.hidden = changed || !(host?.kind === 'github' || host?.kind === 'imgbed')
    admin.removeAttribute('href')
    if (!admin.hidden)
      admin.href =
        host.kind === 'github'
          ? (globalThis.SuiteAuth?.images || 'https://foxerw.github.io/picmoor') +
            '/#' +
            new URLSearchParams({ repo: host.repo, dir: host.dir })
          : settings(host).base + '/admin/'
    $('mediaActive').textContent = host
      ? { github: 'GitHub', imgbed: 'PicMoor', custom: '自定义' }[host.kind]
      : '未配置'
    $('mediaTarget').textContent = changed
      ? '设置有改动，请先保存'
      : host
        ? '上传到 ' + target()
        : '请先选择图床并保存配置'
    $('uploadMedia').disabled =
      busy || !ready() || !pending() || current().some((ref) => !tray.has(ref))
    $('uploadMedia').textContent = '单独公开上传' + (pending() ? ' · ' + pending() + ' 张' : '')
  }
  function populate() {
    form.reset()
    changed = false
    $('hostKind').value = host?.kind || 'github'
    if (host?.kind === 'github') {
      $('mediaRepo').value = host.repo
      $('mediaDir').value = host.dir
      $('mediaCDN').value = host.base
    } else if (host) {
      $('mediaEndpoint').value = host.base
      $('mediaField').value = host.field || 'file'
      $('mediaProperty').value = host.property || 'data.url'
      $('mediaAuth').value = host.auth || 'Bearer'
    }
    $('mediaRemember').checked = !!account.imageHost?.secret
    $('mediaSecret').placeholder = secret ? '已配置 · 留空继续使用' : '仅填写图床上传令牌'
    toggle()
  }
  function render() {
    if (!dialog.open) return
    const list = $('mediaList'),
      pendingRefs = current()
    list.replaceChildren()
    const items = [...new Set([...pendingRefs, ...Array.from(tray.keys()).reverse()])]
    $('mediaSummary').textContent = pendingRefs.length
      ? '本篇待上传 · ' + pendingRefs.length + ' 张'
      : '本次使用的图片'
    for (const ref of items) {
      const item = tray.get(ref)
      const card = el('div', '', 'media-tile')
      if (!item) {
        card.append(
          el('small', '缺少本机文件 · ' + fileName(ref).slice(0, 8)),
          el('small', '请重新选择同一图片'),
        )
      } else {
        const img = el('img')
        img.src = item.preview
        img.alt = '图片 ' + fileName(ref).slice(0, 8)
        const link = item.links.get(JSON.stringify(host)) || Array.from(item.links.values()).at(-1)
        const here = pendingRefs.includes(ref)
        card.append(
          img,
          el(
            'small',
            (here ? '待上传' : link ? '已上传' : '本机') +
              ' · ' +
              Math.ceil(item.blob.size / 1024) +
              'K',
          ),
        )
        const reuse = button('再次插入', () => {
          dialog.close()
          insert([link || ref])
        })
        reuse.className = 'text'
        card.append(reuse)
        if (link) {
          const copy = button('复制链接', async () => {
            try {
              await navigator.clipboard.writeText(link)
              say('图片地址已复制，可粘贴到封面字段或其他文章。')
            } catch {
              say('此浏览器无法复制，请从原稿中选取图片地址。', true)
            }
          })
          copy.className = 'text'
          card.append(copy)
        }
      }
      list.append(card)
    }
    $('mediaLocal').textContent =
      (account.paired
        ? '草稿图片随原稿加密同步。'
        : key
          ? '本机加密缓存。'
          : '原图仅在本页暂存，离开前请保存原稿和图片。') +
      '一键发布时会自动上传所用配图。支持 PNG、JPEG、WebP、GIF，单张 ≤ 10 MiB。'
    toggle()
  }
  function open(after) {
    const back = typeof after === 'function' ? after : null
    $('mediaBack').textContent = back ? '返回发布' : '返回编辑'
    $('mediaBack').onclick = () => {
      dialog.close()
      back?.()
    }
    retry()
    populate()
    $('mediaSettings').open = !ready()
    say()
    if (!dialog.open) dialog.showModal()
    render()
    dialog.scrollTop = 0
  }
  function lock(value) {
    busy = value
    dialog.querySelectorAll('button,input,select').forEach((n) => (n.disabled = value))
    if (!value) toggle()
  }
  dialog.oncancel = (e) => {
    if (busy) e.preventDefault()
  }
  dialog.onclose = () => {
    $('mediaSecret').value = ''
  }
  $('openMedia').onclick = open
  form.oninput = (e) => {
    changed = true
    if (['hostKind', 'mediaEndpoint', 'mediaAuth'].includes(e.target.id)) {
      $('mediaSecret').value = ''
      $('mediaSecret').placeholder = '仅填写图床上传令牌'
    }
    toggle()
  }
  async function store(next, token, remember) {
    if (key)
      await account.saveImageHost(
        next ? { config: next, secret: remember ? token : '' } : undefined,
      )
    else if (next) localStorage.setItem(configKey, JSON.stringify(next))
    else localStorage.removeItem(configKey)
    host = next
    secret = token
    populate()
  }
  $('hostForget').onclick = async () => {
    lock(true)
    try {
      await store(undefined, '', false)
      say('已清除当前配置，远程图片仍保留。')
    } catch (e) {
      say(e.message, true)
    } finally {
      lock(false)
    }
  }
  form.noValidate = true
  form.onsubmit = async (e) => {
    e.preventDefault()
    if (busy) return
    if (kind() === 'github' && !account.session) {
      await account.signIn(() => {
        toggle()
        say('已连接 GitHub，请核对图片仓库并保存。')
      })
      return
    }
    lock(true)
    try {
      const git = kind() === 'github'
      let config = settings({
        kind: kind(),
        base: $(git ? 'mediaCDN' : 'mediaEndpoint').value.trim(),
        repo: git ? repositoryName($('mediaRepo').value) : '',
        dir: $('mediaDir').value.trim(),
        field: $('mediaField').value.trim(),
        property: $('mediaProperty').value.trim(),
        auth: $('mediaAuth').value,
      })
      const same =
        host?.kind === config.kind && host.base === config.base && host.auth === config.auth
      const token = needsToken() ? $('mediaSecret').value.trim() || (same ? secret : '') : ''
      if (needsToken())
        assert(
          token && !/github_pat_|gh[pousr]_/i.test(token),
          '请填写图床专用令牌，不能使用 GitHub 令牌',
        )
      say('正在检查图床…')
      if (token) assert(!config.base.includes(token), '请勿将密钥填入图床地址')
      if (git) config = await account.session.checkImageHost(config)
      if (config.kind === 'imgbed') Object.assign(config, await postImage(config, token))
      await store(config, token, $('mediaRemember').checked)
      $('mediaSettings').open = false
      say(
        config.kind === 'imgbed'
          ? '已连接 · 单张上限 ' +
              Math.min(10, config.limit) +
              ' MiB' +
              (config.references ? ' · 已开启引用追踪' : ' · 服务未开启引用追踪')
          : '配置已保存。上传前请核对目标。',
      )
    } catch (e) {
      say(e.message, true)
    } finally {
      lock(false)
    }
  }
  function keep(item) {
    const existing = tray.get(item.ref)
    if (existing) {
      URL.revokeObjectURL(item.preview)
      return existing
    }
    failures.delete(item.ref)
    tray.set(item.ref, item)
    return item
  }
  async function cache(item) {
    if (key) await attachment(key, item.ref, encode64(item.bytes))
  }
  async function readLocal(ref) {
    const item = tray.get(ref)
    if (item) return item.bytes
    if (!key) return
    const original = key
    const box = await attachment(original, ref)
    if (box && key === original) return decode64(await unseal(original, 'photo:' + ref, box))
  }
  async function restore(ref, originalKey) {
    if (key !== originalKey || tray.has(ref) || !current().includes(ref)) return
    let bytes
    try {
      bytes = await readLocal(ref)
    } catch {
      if (!account.paired) throw Error('本机缓存无法解锁，请重新插入原图')
    }
    const cached = !!bytes
    if (!cached) bytes = await account.remotePhoto(ref)
    assert(bytes, '缺少图片，请在原设备同步或重新选择同一文件')
    if (key !== originalKey) return
    if (!current().includes(ref)) return
    const item = await readImage(new Blob([bytes]))
    if (key !== originalKey || item.ref !== ref) {
      URL.revokeObjectURL(item.preview)
      throw Error('图片校验未通过')
    }
    keep(item)
    if (!cached) await cache(item)
  }
  function load(ref) {
    if (tray.has(ref) || !key) return Promise.resolve()
    if (loading.has(ref)) return loading.get(ref)
    const originalKey = key
    // Decode sequentially to avoid spiking memory on mobile.
    const task = loadingQueue
      .then(() => restore(ref, originalKey))
      .catch((e) => {
        if (key === originalKey) failures.set(ref, e.message)
      })
      .finally(() => {
        if (loading.get(ref) !== task) return
        loading.delete(ref)
        if (current().includes(ref)) {
          update()
          render()
        }
      })
    loadingQueue = task
    loading.set(ref, task)
    return task
  }
  function retry() {
    failures.clear()
    refresh()
  }
  function refresh() {
    const list = current()
    $('mediaCount').hidden = !list.length
    $('mediaCount').textContent = list.length
    const info = $('photoStatus')
    info.hidden = !list.length
    if (!list.length) return
    const missing = list.filter((ref) => !tray.has(ref))
    if (key) for (const ref of missing) if (!failures.has(ref)) load(ref)
    const failed = missing.find((ref) => failures.has(ref))
    info.textContent = failed
      ? failures.get(failed)
      : missing.length
        ? key
          ? '读取草稿图片中 · ' + missing.length + ' 张'
          : '缺少图片，请重新选择原图'
        : (account.paired ? '随原稿加密同步' : '图片留在本机') + ' · 发布时自动上传所用配图'
    info.classList.toggle('error', !!failed)
  }
  function identity(keepCurrent = false) {
    if (key && key !== account.mediaKey && !keepCurrent) {
      for (const item of tray.values()) URL.revokeObjectURL(item.preview)
      tray.clear()
      loading.clear()
      failures.clear()
      $('mediaList').replaceChildren()
    }
    const previous = key
    key = account.mediaKey
    failures.clear()
    const previousHost = host
    const temporary = secret
    secret = account.imageHost?.secret || ''
    host = account.imageHost?.config
    if (!key) {
      try {
        const saved = JSON.parse(localStorage.getItem(configKey))
        if (saved) {
          settings(saved)
          host = saved
        }
      } catch {
        host = undefined
      }
    }
    if (
      !previous &&
      !key &&
      account.session &&
      host &&
      JSON.stringify(previousHost) === JSON.stringify(host)
    )
      secret = temporary
    if (key && (!previous || keepCurrent))
      for (const item of tray.values())
        cache(item).catch(() => showError('本机图片未能加密保存，请备份原稿'))
    if (dialog.open) {
      if (host || kind() !== 'github') populate()
      render()
    }
    refresh()
  }
  function insert(links) {
    const head = source.value.match(/^---[ \t]*\n[\s\S]*?\n---[ \t]*\n/)?.[0].length || 0
    const pos = source.selectionStart < head ? source.value.length : source.selectionStart
    const text = links.map((href) => '![图片](' + href + ')').join('\n\n')
    const before = source.value.slice(0, pos)
    const after = source.value.slice(pos)
    source.setRangeText(
      (before && !before.endsWith('\n') ? '\n\n' : '') +
        text +
        (after.startsWith('\n') ? '\n' : '\n\n'),
      pos,
      pos,
      'end',
    )
    edited()
    update()
    if (!dialog.open) source.focus()
  }
  async function add(files) {
    if (!files.length || busy || reading) return
    reading = true
    const before = source.value
    try {
      assert(files.length <= 20, '每次最多添加 20 张图片')
      const links = []
      for (const file of files) {
        assert(
          [...tray.values()].reduce((n, x) => n + x.bytes.length, 0) + file.size <=
            80 * 1024 * 1024,
          '本页暂存上限为 80 MiB，请保存后重新打开',
        )
        const item = keep(await readImage(file))
        await cache(item)
        if (!current().includes(item.ref)) links.push(item.ref)
      }
      assert(source.value === before, '原稿已更改，图片已暂存，可从图床重新插入')
      if (links.length) insert([...new Set(links)])
      else {
        if (account.paired) edited()
        update()
      }
      if (dialog.open) say('已加入草稿，发布时会自动上传。')
    } catch (e) {
      if (dialog.open) say(e.message, true)
      else showError(e.message)
    } finally {
      reading = false
      render()
    }
  }
  $('pickMedia').onclick = $('chooseMedia').onclick = () => $('mediaFiles').click()
  $('mediaFiles').onchange = (e) => {
    const files = Array.from(e.target.files)
    e.target.value = ''
    add(files)
  }
  source.onpaste = (e) => {
    const files = Array.from(e.clipboardData?.files || []).filter((f) =>
      f.type.startsWith('image/'),
    )
    if (files.length) {
      e.preventDefault()
      add(files)
    }
  }
  source.ondragover = (e) => {
    if (e.dataTransfer.types.includes('Files')) e.preventDefault()
  }
  source.ondrop = (e) => {
    if (e.dataTransfer.files.length) {
      e.preventDefault()
      add(Array.from(e.dataTransfer.files))
    }
  }
  function destination() {
    if (!host) return
    const connected = host.kind === 'github' ? account.session : host.auth === 'none' || secret
    return {
      host,
      label: target(),
      connected: !!connected,
      tracking: host.kind === 'github' || (host.kind === 'imgbed' && host.references === true),
    }
  }
  async function track(jobs, title) {
    const dest = destination()
    if (!dest?.tracking) return ''
    const config = dest.host,
      token = secret,
      session = account.session
    try {
      assert(dest.connected, '图床未连接')
      const updates = await referenceUpdates(config, jobs, title)
      if (!updates.length) return ''
      for (let i = 0; i < updates.length; i += 32) {
        const batch = updates.slice(i, i + 32)
        if (config.kind === 'github') await session.trackReferences(config, batch)
        else await writeReferences(config, token, batch)
      }
      return ' 已同步图床引用。'
    } catch {
      return jobs.some((j) => j.state === 'withdrawn')
        ? ' 图床引用未能同步，旧记录可能保留。请检查图床索引。'
        : ' 图床引用未能同步，请检查图床连接后重新发布同一篇文章。'
    }
  }
  async function prepare(list) {
    assert(!reading && !account.syncing && !account.conflict, '请等待图片读取完成并核对同步状态')
    for (const ref of list) if (!tray.has(ref)) await load(ref)
    const items = list.map((ref) => {
      const item = tray.get(ref)
      assert(item, failures.get(ref) || '缺少图片，请在原设备同步或重新插入同一文件')
      if (host?.kind === 'imgbed') {
        assert(host.types.includes(formats[item.ext]), '当前 PicMoor 不接受 ' + formats[item.ext])
        assert(item.blob.size <= host.limit * 1024 * 1024, '图片超过当前图床的大小限制')
      }
      return item
    })
    return items
  }
  // Both manual uploads and one-click publication stage the substitutions.
  // Reuse acknowledged requests while the page remains open.
  async function upload({ list, before, provider }, report) {
    const items = await prepare(list)
    const destinationKey = JSON.stringify(provider)
    let text = before,
      completed = 0
    try {
      for (const item of items) {
        assert(
          source.value === before && provider === host && destination()?.connected,
          '原稿或图床已变化，请重新核对',
        )
        report('正在上传配图 ' + (completed + 1) + ' / ' + items.length + ' …')
        let url = item.links.get(destinationKey)
        if (!url) {
          url =
            provider.kind === 'github'
              ? await account.session.uploadImage(provider, item)
              : await postImage(provider, secret, item)
          item.links.set(destinationKey, url)
        }
        completed++
        text = text.replaceAll(item.ref, () => url)
      }
      assert(source.value === before && provider === host, '原稿或图床已变化，请重新核对')
      return text
    } catch (e) {
      throw Error(e.message + ' 已完成 ' + completed + ' 张，原稿未改动。重试将复用成功结果。')
    }
  }
  function apply(before, text) {
    assert(source.value === before, '原稿已更改，请重新核对')
    source.value = text
    edited()
    update()
  }
  $('uploadMedia').onclick = async () => {
    if (busy || reading || !ready() || !pending()) return
    const batch = { list: current(), before: source.value, provider: host }
    lock(true)
    try {
      apply(batch.before, await upload(batch, say))
      say('已替换 ' + batch.list.length + ' 张图片的链接。可返回编辑，预览各站内容。')
    } catch (e) {
      say(e.message, true)
    } finally {
      lock(false)
      render()
    }
  }
  function preview(token) {
    const item =
      tray.get(token.href) ||
      [...tray.values()].find((it) => [...it.links.values()].includes(token.href))
    if (!item) {
      if (token.href.startsWith(placeholder))
        return el(
          'span',
          loading.has(token.href) ? '〔正在解密配图…〕' : '〔草稿图片 · 请在图床中补齐原图〕',
        )
      try {
        const a = el('a', '查看配图 · ' + (token.text || '打开原图') + ' ↗')
        a.href = publicURL(token.href)
        a.target = '_blank'
        a.rel = 'noopener noreferrer'
        return a
      } catch {
        return
      }
    }
    const img = el('img')
    img.alt = token.text
    img.src = item.preview
    return img
  }
  function backup(slug) {
    const zip = { [slug + '.md']: strToU8(source.value) }
    for (const ref of current()) {
      if (!tray.has(ref)) {
        if (!confirm('部分本机图片缺失，仍要保存现有内容？')) return false
        break
      }
    }
    for (const ref of current())
      if (tray.has(ref)) zip['images/' + fileName(ref)] = tray.get(ref).bytes
    download(zipSync(zip, { level: 0 }), slug + '-draft.zip', 'application/zip')
    return true
  }
  window.addEventListener('beforeunload', (e) => {
    if (busy || reading) {
      e.preventDefault()
      e.returnValue = ''
    }
  })
  window.addEventListener('pagehide', () => {
    secret = ''
    $('mediaSecret').value = ''
  })
  identity()
  return {
    refresh,
    retry,
    readLocal,
    open,
    pending,
    identity,
    preview,
    backup,
    destination,
    track,
    prepare,
    upload,
    apply,
  }
}
