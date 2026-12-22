// Offline demo adapter for LifeFolio 702d58c. Existing archive imports stay unchanged.
const defaultLibrary=library
library=function(){
 if(demo)return defaultLibrary()
 return '<div class="line" style="margin:12px 0 24px"><button id="receivePost" class="sub" onclick="document.getElementById(\'incomingPost\').click()">'+icon('file',16)+' 接收 OnePost 草稿</button><input hidden type="file" id="incomingPost" accept=".json" onchange="receivePostFile(this.files[0]);this.value=\'\'"><small>独立离线试用版 · 文件仅存入草稿箱</small></div>'+defaultLibrary()
}
async function receivePostFile(file){
 if(!file||demo||ghRunning||pageBusy||blocked||dirty||busy)return announce('请等待保存完成再打开文件')
 try{
  if(file.size>16000)throw Error()
  const v=JSON.parse(await file.text())
  if(v.format!=='OnePost/1'||v.draft!==true||typeof v.slug!=='string'||v.slug.length>48||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v.slug)||!valid(v.date)||v.date>now())throw Error()
  for(const [k,n] of Object.entries({body:1000,title:180,stage:180,project:180,link:2000}))if(typeof v[k]!=='string'||v[k].length>n)throw Error()
  if(!v.title.trim()||!v.body.trim()||v.link&&(!v.link.startsWith('https://')||!safeURL(v.link)))throw Error()
  const id='onepost-'+v.slug
  const old=papers().find(p=>p.id===id)
  if(old&&!old.draft)return announce('同一原稿已归档，不会自动替换。')
  const match=projects().findIndex(p=>p.name===v.project)
  const create=v.project&&match<0
  const pid=old?.pid??(create?-2:match)
  const choices=projectOptions(pid)+(create?'<option value="-2" '+(pid===-2?'selected':'')+'>新建项目 · '+e(v.project)+'</option>':'')
  const rev=ghChange
  pop(old?'更新已有草稿':'接收 OnePost 草稿','<b>'+e(v.title)+'</b><small>'+e(v.date)+' · '+e(v.stage)+'</small><p>'+e(v.body)+'</p><small style="overflow-wrap:anywhere">'+e(v.link)+'</small><label>归属项目<select name="project">'+choices+'</select></label><small>'+(old?'继续会替换已存在的同名草稿，保留原有的下一步。':'确认后保存在这个离线版的草稿箱。不会自动归档或公开。')+'</small>',fields=>{
   if(rev!==ghChange||demo||blocked||ghRunning){announce('档案有变化，请重新打开。');return false}
   let index=Number(fields.project)
   if(index===-2&&create){
    index=projects().length
    db.projects=[...projects(),{name:v.project,goal:'',plan:'',cover:'pen',steps:v.stage?[v.stage]:[],archived:false}]
   }
   putPaper({id,pid:index,name:v.title,stage:v.stage,date:v.date,link:v.link,body:v.body,draft:true,next:old?.next||'',updated:Date.now()})
   tab=9
  },old?'确认替换草稿':'存入草稿箱')
 }catch{announce('请使用当日或更早的 .onepost.json 文件。')}
}
