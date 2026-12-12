import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { resolve } from 'node:path'

// Build the worker from Vite's output, including the exact Rust WASM version.
const dir = resolve('apps/web/dist')
// The first release cached '/' indefinitely. This second entry also lets
// players open a fresh build while their previous tab is still running.
await mkdir(resolve(dir, 'play'), { recursive: true })
await copyFile(resolve(dir, 'index.html'), resolve(dir, 'play/index.html'))
const files = [
  'index.html',
  'mark.svg',
  ...(await readdir(resolve(dir, 'assets'))).sort().map((f) => 'assets/' + f),
]
const hash = createHash('sha256')
for (const file of files) hash.update(file).update(await readFile(resolve(dir, file)))
const cacheName = 'rro-static-' + hash.digest('hex').slice(0, 16)
const paths = files.map((f) => '/' + f)
await writeFile(
  resolve(dir, 'sw.js'),
  `
const cacheName=${JSON.stringify(cacheName)}
const assets=${JSON.stringify(paths)}
self.addEventListener('install',event=>{
  event.waitUntil(caches.open(cacheName).then(cache=>
    cache.addAll(assets.map(path=>new Request(path,{cache:'reload'})))).then(()=>self.skipWaiting()))
})
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys
    .filter(name=>name.startsWith('rro-static-')&&name!==cacheName)
    .map(name=>caches.delete(name)))).then(()=>self.clients.claim()))
})
self.addEventListener('fetch',event=>{
  const request=event.request
  const url=new URL(request.url)
  if(request.method!=='GET'||url.origin!==self.location.origin)return
  const path=['/','/play','/play/','/play/index.html'].includes(url.pathname)?'/index.html':url.pathname
  if(!assets.includes(path))return
  if(path==='/index.html'){
    event.respondWith(fetch('/index.html',{cache:'no-cache'}).then(res=>{
      if(!res.ok)throw new Error('page unavailable')
      return res
    }).catch(()=>caches.open(cacheName).then(cache=>cache.match(path))))
    return
  }
  event.respondWith(caches.open(cacheName).then(cache=>cache.match(path)).then(hit=>hit||fetch(request)))
})
`,
)
