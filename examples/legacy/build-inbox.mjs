// Optional companion, using a locally supplied LifeFolio HTML build.
import { readFileSync, writeFileSync } from 'node:fs'
const [input, output] = process.argv.slice(2)
if (!input || !output)
  throw Error('node build-inbox.mjs path/to/lifefolio/index.html LifeFolio-Inbox.html')
const seed = readFileSync(input, 'utf8')
const adapter = readFileSync(new URL('./inbox.js', import.meta.url), 'utf8')
const key = "const KEY='foxtrail.open.1'"
if (!seed.includes(key) || !seed.includes('openDB();') || !seed.includes('function library()'))
  throw Error('LifeFolio build mismatch')
const html = seed
  .replace(key, "const KEY='onepost.offline.v1'")
  .replace(
    'openDB();',
    () => adapter + '\nopenDB().then(()=>{if(ready&&!location.hash&&showPortal)begin()});',
  )
writeFileSync(output, html, { flag: 'wx' })
