import { zipSync, strToU8 } from 'fflate'
import { parseArticle } from '../article.mjs'
import { connect } from './github.mjs'
import { assert } from '../validation.mjs'
import { derive, draftID, same, unseal, readBox } from './vault.mjs'
import { pair, reconcile, checkWorkspace } from './sync.mjs'
import { fetchDraftImage } from './draft-images.mjs'
import { loadProfile, saveProfile } from './device.mjs'

const prefix = 'onepost.sha.v1.'
export function localReceipts() {
  const result = {}
  for (let i = 0; i < localStorage.length; i++) {
    const name = localStorage.key(i)
    if (name?.startsWith(prefix + 'github:'))
      result[name.slice(prefix.length)] = localStorage.getItem(name)
  }
  return result
}
const byDate = (docs) => Object.entries(docs).sort((a, b) => b[1].modified - a[1].modified)
const stamp = (value) => new Date(value).toLocaleString('zh-CN', { hour12: false })

export function accountUI({ $, el, button, editor, download }) {
  let session, record, state, deviceKey, archiveKey, mode, callback
  let saving = Promise.resolve(),
    syncing = false,
    pending = false,
    version = 0,
    autoTimer,
    saveTimer,
    storageError
  let otherToken = false,
    lastSync = '',
    backedUp = -1,
    authBusy = false
  const dialog = $('connection')
  const ready = loadProfile()
    .then((v) => {
      record = v
      header()
    })
    .catch(() => {
      storageError = '本机存储不可用，请允许浏览器使用 IndexedDB。'
    })
  const workspace = () => state?.workspace
  function header() {
    $('accountLabel').textContent = session
      ? '@' + session.login
      : state
        ? '离线工作区'
        : record
          ? '解锁 GitHub'
          : '连接 GitHub'
    $('account').classList.toggle('connected', !!session)
    $('workspace').hidden = !workspace()
  }
  function status(message, error = false) {
    $('syncStatus').textContent = message
    $('syncStatus').classList.toggle('error', error)
  }
  function toastError(e) {
    status(e.message, true)
  }
  function latest() {
    const w = workspace()
    return w?.data.drafts[w.current]
  }
  function showCopy() {
    $('conflictNote').hidden = !latest()?.conflict
  }
  function install() {
    const w = workspace()
    if (!latest()) w.current = byDate(w.data.drafts)[0]?.[0]
    editor.install(w.data.sites, latest()?.source)
    showCopy()
  }
  function save() {
    if (!deviceKey) return Promise.resolve()
    pending = true
    const snapshot = structuredClone(state),
      rev = version,
      key = deviceKey
    saving = saving
      .catch(() => {})
      .then(async () => {
        record = await saveProfile(record, key, snapshot)
        if (rev === version) pending = false
      })
    return saving
  }
  async function requireCurrentTab() {
    const stored = await loadProfile()
    assert(stored?.revision === record?.revision, '另一标签页已更改本机数据，请先导出备份再刷新')
  }
  async function flush() {
    clearTimeout(saveTimer)
    if (pending) await save()
    else await saving
  }
  function schedule() {
    clearTimeout(autoTimer)
    if (state?.auto && workspace() && session)
      autoTimer = setTimeout(() => {
        if (document.hidden || document.querySelector('dialog[open]') || syncing) {
          schedule()
          return
        }
        synchronize().catch(toastError)
      }, 15000)
  }
  function changed() {
    version++
    pending = true
    status('已编辑 · 等待同步')
    clearTimeout(saveTimer)
    const rev = version
    saveTimer = setTimeout(
      () =>
        save()
          .then(() => {
            if (version === rev && !syncing) status('本机已加密保存 · 待同步')
          })
          .catch(toastError),
      350,
    )
    schedule()
  }
  function edit(fresh = false) {
    const w = workspace()
    if (!w) return
    if (fresh || !w.current) w.current = draftID()
    w.data.drafts[w.current] = { ...latest(), source: editor.source(), modified: Date.now() }
    showCopy()
    changed()
  }
  function settings(sites) {
    const w = workspace()
    if (!w) return false
    const revised = { ...w.data, sites }
    checkWorkspace(revised, w.link, editor.checkConfig)
    w.data = revised
    changed()
    return true
  }

  async function synchronize(restore = false) {
    const w = workspace()
    if (!w) return
    assert(session, '离线状态，请先连接 GitHub')
    assert(!syncing, '同步尚未结束，请稍后再试')
    syncing = true
    clearTimeout(autoTimer)
    $('syncNow').disabled = true
    status('正在核对私有仓库…')
    const rev = version
    try {
      await flush()
      await requireCurrentTab()
      const result = await reconcile(
        session,
        structuredClone(w),
        archiveKey,
        editor.checkConfig,
        () => rev === version,
        restore,
        editor.readPhoto,
        status,
      )
      // The editor stays interactive while the network is slow. Never replace
      // a newer edit with an earlier in-flight snapshot.
      if (rev !== version || document.querySelector('#settings[open],#library[open]')) {
        schedule()
        throw Error('编辑器内容有变化，请再次同步')
      }
      const updated = !same(w.data, result.data)
      w.sha = result.sha
      w.base = result.data
      w.data = structuredClone(result.data)
      w.current = result.copies.get(w.current) || w.current
      if (updated) install()
      editor.retryPhotos()
      version++
      await save()
      lastSync = stamp(Date.now())
      if (rev + 1 === version)
        status(result.copies.size ? '已保留冲突副本，请查看原稿库' : '已同步 · ' + lastSync, false)
    } finally {
      syncing = false
      $('syncNow').disabled = false
    }
  }
  $('syncNow').onclick = () => synchronize().catch(toastError)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && pending) flush().catch(toastError)
    if (
      !document.hidden &&
      workspace() &&
      session &&
      state.auto &&
      !syncing &&
      !document.querySelector('dialog[open]')
    )
      schedule()
  })
  window.addEventListener('online', schedule)
  window.addEventListener('beforeunload', (e) => {
    if (pending || syncing || authBusy) {
      e.preventDefault()
      e.returnValue = ''
    }
  })
  window.addEventListener('pagehide', () => {
    clearSecrets()
    session = undefined
  })
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) {
      if (state) location.reload()
      else header()
    }
  })

  const receipts = {
    get(key) {
      const w = workspace()
      if (w) return w.data.receipts[key]
      try {
        return localStorage.getItem(prefix + key)
      } catch {
        throw Error('无法读取发布记录，请允许浏览器存储')
      }
    },
    async set(key, sha, history) {
      try {
        const w = workspace()
        if (!w) localStorage.setItem(prefix + key, sha)
        else {
          w.data.receipts[key] = sha
          w.data.history[draftID()] = history
          version++
          await save()
          status('发布记录待同步')
        }
        return true
      } catch {
        return false
      }
    },
  }
  // Only fetch an attachment referenced by the unlocked, authenticated
  // workspace. Re-check ownership and visibility before each remote read.
  async function remotePhoto(ref) {
    const w = workspace(),
      active = session,
      key = archiveKey
    const entry = w?.data.assets?.[ref]
    if (!entry) return
    assert(active, '此设备尚未缓存这张图片，请联网解锁私有仓库')
    const remote = await active.workspace(w.link.repo, w.link)
    assert(active === session && key === archiveKey, '工作区已切换')
    const bytes = await fetchDraftImage(remote, key, ref, entry)
    assert(
      active === session &&
        key === archiveKey &&
        workspace()?.data.assets?.[ref]?.sha === entry.sha,
      '图片已变更，请再次同步',
    )
    return bytes
  }
  async function beforePublish() {
    const w = workspace()
    if (!w) return
    assert(!syncing, '正在同步，请结束后重新预览')
    assert(!latest()?.conflict, '请先处理冲突副本')
    checkWorkspace(w.data, w.link, editor.checkConfig)
    await flush()
    await requireCurrentTab()
    const remote = await session.workspace(w.link.repo, w.link)
    assert(remote.sha === w.sha, '云端有新版本，请返回编辑并立即同步，再次核对文章后发布')
  }
  async function afterPublish() {
    if (!workspace()) return ''
    try {
      await synchronize()
      return ' 已同步到私有仓库。'
    } catch (e) {
      toastError(e)
      return ' 博客提交结果已保留，工作区未同步。' + e.message
    }
  }

  function list(history) {
    const w = workspace()
    const entries = $('entries')
    entries.replaceChildren()
    const searchable = []
    const search = $('findEntry')
    $('noEntries').hidden = true
    search.value = ''
    search.placeholder = history ? '搜索仓库、路径或提交' : '搜索标题和正文'
    search.oninput = () => {
      const term = search.value.trim().toLowerCase()
      let found = false
      for (const [index, row] of Array.from(entries.children).entries()) {
        row.hidden = !searchable[index].toLowerCase().includes(term)
        if (!row.hidden) found = true
      }
      $('noEntries').hidden = found
    }
    $('libraryTitle').textContent = history ? '发布记录' : '原稿库'
    $('libraryTools').hidden = history
    if (history) {
      for (const h of Object.values(w.data.history).sort((a, b) => b.time - a.time)) {
        const row = el('div', '', 'entry')
        const a = el('a', h.commit.slice(0, 8) + ' ↗')
        a.href = 'https://github.com/' + h.repo + '/commit/' + h.commit
        a.target = '_blank'
        a.rel = 'noopener noreferrer'
        row.append(
          el('strong', h.repo + ' / ' + h.branch),
          el('small', h.path),
          el('small', stamp(h.time)),
          a,
        )
        searchable.push([h.repo, h.branch, h.path, h.commit].join(' '))
        entries.append(row)
      }
    } else {
      for (const [id, doc] of byDate(w.data.drafts)) {
        const row = button('', () => {
          w.current = id
          install()
          $('library').close()
          save().catch(toastError)
        })
        row.className = 'entry'
        row.setAttribute('aria-current', String(id === w.current))
        const title =
          doc.source.match(/^title:\s*(.+)$/m)?.[1] ||
          doc.source.match(/^# (.+)$/m)?.[1] ||
          '未命名原稿'
        row.append(
          el('strong', (doc.conflict ? '冲突副本 · ' : '') + title.slice(0, 110)),
          el('small', stamp(doc.modified) + (id === w.current ? ' · 当前原稿' : '')),
        )
        searchable.push(doc.source + (doc.conflict ? ' 冲突副本' : ''))
        entries.append(row)
      }
    }
    search.hidden = !entries.childElementCount
    if (!entries.childElementCount)
      entries.append(
        el(
          'small',
          history
            ? '暂无提交历史。旧版发布记录只包含用于更新的文件版本。'
            : '编辑或打开一篇文章后，将自动加入原稿库。',
        ),
      )
    $('library').showModal()
  }
  $('libraryButton').onclick = () => list(false)
  $('historyButton').onclick = () => list(true)
  $('newDraft').onclick = () => {
    const date = new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 10)
    editor.install(
      workspace().data.sites,
      '---\nslug: post-' +
        date +
        '-' +
        draftID().slice(0, 6) +
        '\ntitle: 新的文章\ndate: ' +
        date +
        '\nsummary: 请填写一句话摘要\ntags: []\ntargets: []\ndraft: true\n---\n\n从这里开始写作。\n',
    )
    edit(true)
    $('library').close()
    $('source').focus()
  }
  $('resolveCopy').onclick = () => {
    const current = workspace().current
    let slug
    try {
      slug = parseArticle(latest().source).slug
    } catch {
      return alert('请先补全原稿信息并设置独立的 slug。')
    }
    for (const [id, other] of Object.entries(workspace().data.drafts)) {
      if (id === current) continue
      let otherSlug
      try {
        otherSlug = parseArticle(other.source).slug
      } catch {
        continue
      }
      if (slug === otherSlug) return alert('请为冲突副本设置不重复的 slug，避免覆盖另一篇文章。')
    }
    if (confirm('已核对两版内容，保留为独立原稿？')) {
      delete latest().conflict
      showCopy()
      changed()
    }
  }

  const sharedLogin = () => globalThis.SuiteAuth?.selected($('auth'))
  function options() {
    const unlock = mode === 'unlock'
    const setup = mode === 'setup'
    const remember = !sharedLogin() && $('remember').checked
    const sync = $('enableSync').checked
    const needToken = !sharedLogin() && (!unlock || !record?.remembered || otherToken)
    $('useNewToken').hidden = !!sharedLogin() || !unlock || needToken
    $('replaceChoice').hidden = mode !== 'replace' || !workspace()
    const password = unlock || (setup && (sync || remember))
    $('options').hidden = !setup
    $('repoFields').hidden = !setup || !sync
    $('passFields').hidden = !password
    $('confirmLabel').hidden = unlock
    $('lockedActions').hidden = !unlock
    $('offline').hidden = !record?.paired
    $('tokenLabel').hidden = $('tokenHelp').hidden = !needToken
    $('token').required = needToken
    $('syncRepo').required = setup && sync
    $('passphrase').required = password
    $('repeatPass').required = setup && password
    $('privacy').hidden = !!sharedLogin() || unlock || password || mode === 'replace'
    $('passHint').textContent = unlock
      ? '输入本机加密口令。口令和令牌不会写入同步仓库。'
      : '各设备使用相同口令。请单独保管，遗失无法找回。'
    $('authorize').textContent = unlock
      ? '解锁并连接'
      : setup && sync
        ? '检查私有仓库'
        : '验证并连接'
  }
  $('enableSync').onchange = $('remember').onchange = options
  function clearSecrets() {
    for (const id of ['token', 'passphrase', 'repeatPass']) $(id).value = ''
  }
  function panel(next) {
    mode = next
    otherToken = false
    $('authError').textContent = $('deviceError').textContent = ''
    clearSecrets()
    $('connected').hidden = next !== 'connected'
    $('auth').hidden = next === 'connected'
    $('connectionTitle').textContent = {
      connected: 'GitHub 连接',
      unlock: '解锁 GitHub',
      setup: '连接 GitHub',
      replace: '更换令牌',
    }[mode]
    $('suiteCenter').hidden = !globalThis.SuiteAuth
    if (globalThis.SuiteAuth) $('suiteCenter').href = globalThis.SuiteAuth.auth
    if (next === 'connected') {
      const w = workspace()
      $('identity').textContent =
        (session ? '已连接 @' : '离线 · @') + (session?.login || state.login)
      $('cloudInfo').hidden = !w
      $('configureCloud').hidden = !!w
      $('forgetToken').hidden = !state?.token
      $('lockVault').hidden = !state
      $('toggleAuto').checked = !!state?.auto
      $('credentialState').textContent = session?.shared
        ? '当前通过共享服务连接。断开本页后，其他应用仍可使用账号中心的会话。'
        : state?.token
          ? '本机已加密记住令牌。锁定后需输入口令。'
          : '令牌仅用于当前会话。'
      if (w) {
        $('cloudName').textContent = w.link.repo + ' / ' + w.link.branch
        $('cloudSummary').textContent =
          Object.keys(w.data.drafts).length +
          ' 篇原稿 · ' +
          Object.keys(w.data.sites).length +
          ' 个站点 · ' +
          Object.keys(w.data.receipts).length +
          ' 条版本记录'
        $('restore').disabled = !session || syncing
        $('toggleAuto').disabled = syncing
      }
    } else {
      $('auth').reset()
      globalThis.SuiteAuth?.mount($('auth'), $('token'), 'onepost', options)
      $('rememberNew').checked = !!state?.token
      if (next === 'setup' && state?.token) $('remember').checked = true
      options()
    }
  }
  async function signIn(after) {
    await ready
    if (!window.isSecureContext && location.protocol !== 'file:')
      return alert('请使用受信任的 HTTPS 页面或独立网页')
    if (syncing) return alert('同步尚未结束，请稍后再试')
    callback = after
    panel(state || session ? 'connected' : record ? 'unlock' : 'setup')
    dialog.showModal()
    if (mode === 'unlock' && record.remembered) $('passphrase').focus()
  }
  $('account').onclick = () => signIn()
  $('useNewToken').onclick = () => {
    otherToken = true
    options()
    $('token').focus()
  }
  $('changeToken').onclick = () => panel('replace')
  $('configureCloud').onclick = () => panel('setup')
  dialog.onclose = clearSecrets
  dialog.oncancel = (e) => {
    if (authBusy) e.preventDefault()
  }
  function busy(value) {
    authBusy = value
    dialog.inert = value
    dialog.setAttribute('aria-busy', String(value))
    $('authorize').textContent = value ? '请稍候…' : '验证并连接'
  }
  async function login(offline = false) {
    if (authBusy) return
    const pass = $('passphrase').value
    const shared = !offline && sharedLogin()
    let token = shared || $('token').value.trim()
    const remember = !shared && $('remember').checked,
      sync = $('enableSync').checked
    const repo = $('syncRepo').value.trim()
    const auto = $('autoSync').checked
    const match = pass === $('repeatPass').value
    clearSecrets()
    busy(true)
    $('authError').textContent = ''
    try {
      let next,
        key,
        remoteKey,
        active,
        migratePhotos = false
      if (mode === 'unlock') {
        key = await derive(pass, readBox(record.box).salt)
        next = await unseal(key, 'device', record.box)
        if (!otherToken && !shared) token = next.token || token
        if (next.workspace) {
          const w = next.workspace
          // A locally cached, unfinished draft may exceed the sync limits.
          // It must remain accessible for editing and export after a reload.
          editor.checkConfig({ version: 1, sites: w.data.sites })
          if (editor.hasOriginal()) {
            if (!confirm('将当前编辑的内容作为独立原稿加入加密工作区？确认后会参与同步。')) return
            w.current = draftID()
            w.data.drafts[w.current] = { source: editor.source(), modified: Date.now() }
          }
          remoteKey = await derive(pass, w.salt)
        }
        if (!offline) {
          active = await connect(token)
          assert(active.login === next.login, '账号与本机配对不符')
          if (otherToken && !shared) {
            if (next.workspace)
              await active.workspace(next.workspace.link.repo, next.workspace.link)
            next.token = token
          }
        }
        if ((!offline && otherToken) || (next.workspace && editor.hasOriginal()))
          record = await saveProfile(record, key, next)
      } else if (mode === 'replace') {
        active = await connect(token)
        if (state) {
          assert(active.login === state.login, '请使用原账号的令牌')
          if (workspace()) await active.workspace(workspace().link.repo, workspace().link)
          await flush()
          next = {
            ...state,
            token: shared
              ? state.token
              : (workspace() ? $('rememberNew').checked : state.token)
                ? token
                : undefined,
          }
          key = deviceKey
          remoteKey = archiveKey
          record = await saveProfile(record, key, next)
        }
      } else {
        if (sync || remember) {
          assert(!storageError, storageError)
          assert(pass && match, '两次口令必须一致')
          key = await derive(pass)
        }
        active = await connect(token)
        if (sync || remember) {
          next = { login: active.login, token: remember ? token : undefined, auto: sync && auto }
          if (state && !state.workspace && active.login === state.login) {
            migratePhotos = true
            next.imageHost = state.imageHost
          }
          if (sync) {
            const paired = await pair(active, repo, pass, editor, (msg) => confirm(msg))
            if (!paired) return
            next.workspace = paired.workspace
            remoteKey = paired.key
          }
          record = await saveProfile(record, key, next)
        } else if (record) record = await saveProfile(record, null, null)
      }
      session = active
      state = next
      deviceKey = key
      archiveKey = remoteKey
      editor.onIdentity(migratePhotos)
      header()
      if (workspace()) {
        install()
        status(
          !session
            ? '已离线解锁'
            : same(workspace().base, workspace().data)
              ? '已连接私有仓库'
              : '本机修改待同步',
        )
        if ((mode === 'unlock' || mode === 'replace') && session) {
          try {
            await synchronize()
          } catch (e) {
            toastError(e)
          }
        } else if (!same(workspace().data, workspace().base)) schedule()
      }
      dialog.close()
      if (!workspace() && callback) callback()
      else if (workspace()) {
        for (const id of ['release', 'settings']) $(id).close()
      }
    } catch (e) {
      $('authError').textContent = e.message
    } finally {
      busy(false)
      options()
    }
  }
  $('auth').onsubmit = (e) => {
    e.preventDefault()
    login()
  }
  $('offline').onclick = () => login(true)
  $('toggleAuto').onchange = async () => {
    state.auto = $('toggleAuto').checked
    schedule()
    try {
      await save()
    } catch (e) {
      $('deviceError').textContent = e.message
    }
  }
  $('forgetToken').onclick = async () => {
    try {
      await flush()
      delete state.token
      delete state.imageHost
      if (workspace()) await save()
      else {
        record = await saveProfile(record, null, null)
        deviceKey = state = undefined
      }
      editor.onIdentity()
      panel('connected')
    } catch (e) {
      $('deviceError').textContent = e.message
    }
  }
  async function end(remove) {
    if (syncing || authBusy) return
    if (
      remove &&
      record &&
      !confirm(
        '将清除本机的加密令牌、配对和工作区缓存，未同步修改可能丢失。远端文件不会删除。确认已备份？',
      )
    )
      return
    try {
      const paired = !!workspace()
      if (paired) await flush()
      if (remove && record) record = await saveProfile(record, null, null)
      clearTimeout(autoTimer)
      session = state = deviceKey = archiveKey = callback = undefined
      editor.onIdentity()
      clearSecrets()
      header()
      dialog.close()
      if (paired) location.reload()
    } catch (e) {
      $(mode === 'unlock' ? 'authError' : 'deviceError').textContent = e.message
    }
  }
  $('disconnect').onclick = $('erase').onclick = () => end(true)
  $('lockVault').onclick = () => end(false)
  $('backup').onclick = () => {
    if (!confirm('明文备份包含原稿、站点和发布记录。请存到安全位置。')) return
    const data = workspace().data
    const zip = {
      'onepost.json': strToU8(JSON.stringify({ version: 1, sites: data.sites }, null, 2)),
      'records.json': strToU8(JSON.stringify({ receipts: data.receipts, history: data.history })),
    }
    for (const [id, d] of Object.entries(data.drafts))
      zip['drafts/' + id + '.md'] = strToU8(d.source)
    download(zipSync(zip), 'onepost-backup.zip', 'application/zip')
    backedUp = version
  }
  $('restore').onclick = async () => {
    if (version !== backedUp) {
      $('deviceError').textContent = '请先导出当前本机备份。'
      return
    }
    if (!confirm('确认备份已下载？这会用云端版本替换本机工作区。')) return
    try {
      busy(true)
      await synchronize(true)
      dialog.close()
    } catch (e) {
      $('deviceError').textContent = e.message
    } finally {
      busy(false)
    }
  }
  header()
  return {
    get session() {
      return session
    },
    remotePhoto,
    get mediaKey() {
      return deviceKey
    },
    get imageHost() {
      return state?.imageHost
    },
    async saveImageHost(host) {
      if (!deviceKey) return
      await flush()
      const old = state.imageHost
      state.imageHost = host
      try {
        await save()
      } catch (e) {
        state.imageHost = old
        throw e
      }
    },
    get paired() {
      return !!workspace()
    },
    get conflict() {
      return !!latest()?.conflict
    },
    get syncing() {
      return syncing
    },
    edit,
    settings,
    receipts,
    signIn,
    beforePublish,
    async syncBeforeImages() {
      const w = workspace()
      if (!w) return
      if (!same(w.base, w.data)) await synchronize()
      await beforePublish()
    },
    afterPublish,
  }
}
