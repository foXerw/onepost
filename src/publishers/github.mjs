import { execFileSync } from 'node:child_process'
import { assert } from '../validation.mjs'
import { validateDestination, verifyRepo, treeSha, fileEntry, githubKey } from './github-shared.mjs'
import { tracked } from './receipt.mjs'

function gh(endpoint, payload) {
  try {
    const args = ['api', '--hostname', 'github.com', endpoint]
    if (payload) args.push('--method', 'PUT', '--input', '-')
    return JSON.parse(
      execFileSync('gh', args, {
        encoding: 'utf8',
        input: payload ? JSON.stringify(payload) : undefined,
        stdio: ['pipe', 'pipe', 'pipe'],
        maxBuffer: 16000000,
        timeout: 45000,
        windowsHide: true,
      }),
    )
  } catch (e) {
    throw Error(
      e.code === 'ENOENT'
        ? '找不到 GitHub CLI，请安装 gh'
        : 'GitHub 请求未确认，请检查 gh 登录、仓库权限和远程版本。',
    )
  }
}

export function github({ options, file, baseDir }) {
  validateDestination(options)
  const { repo, branch, visibility } = options
  const api = 'repos/' + repo
  const verify = () => verifyRepo(gh(api), repo, visibility)
  const id = verify()
  const ref = encodeURIComponent(branch)
  const sha = treeSha(gh(api + '/branches/' + ref), branch)
  const entry = fileEntry(gh(api + '/git/trees/' + sha + '?recursive=1'), file.path)
  const endpoint = api + '/contents/' + file.path.split('/').map(encodeURIComponent).join('/')
  let previous = null
  if (entry) {
    const remote = gh(endpoint + '?ref=' + ref)
    assert(
      remote.sha === entry.sha &&
        remote.encoding === 'base64' &&
        remote.type === 'file' &&
        !remote.submodule_git_url,
      '远程文件已改变',
    )
    previous = Buffer.from(remote.content, 'base64')
  }
  const key = githubKey(id, branch, file.path)
  return tracked({
    key,
    baseDir,
    previous,
    file,
    write() {
      assert(verify() === id, '仓库已更换，停止提交')
      const result = gh(endpoint, {
        branch,
        message: 'Publish ' + file.path + ' via OnePost',
        content: Buffer.from(file.text).toString('base64'),
        ...(entry ? { sha: entry.sha } : {}),
      })
      assert(result.commit?.sha, '提交结果待确认')
      return repo + '@' + branch + ' 已提交 ' + result.commit.sha.slice(0, 8) + '，部署状态请查站点'
    },
  })
}
