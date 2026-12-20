import {createHash} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,mkdirSync,appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const origin='https://polnoch.undercoder57.chatgpt.site';
export function clean(data){
 const {serverTime:time,live,revision,catalogRevision,story}=data;
 if(!Number.isSafeInteger(time)||!Number.isSafeInteger(live?.epoch)||!Number.isSafeInteger(revision)||!Number.isSafeInteger(catalogRevision)||!Array.isArray(data.catalog)||!data.catalog.length||data.older||!story?.fictional||story.asOf>time)throw Error('Not a full public snapshot');
 const catalog=[];
 for(const t of data.catalog){
  if(!Number.isSafeInteger(t.id)||!Array.isArray(t.posts))throw Error('Malformed thread');
  if(t.createdAt!=null?t.createdAt>time:t.scheduled&&!(live.createdThreads?.[t.id]<=time))continue;
  const count=t.createdAt!=null?t.posts.length:t.initialCount+(live.updates[t.id]??[]).filter(v=>v<=time).length;
  const posts=t.posts.slice(0,count).filter(p=>p.createdAt==null||p.createdAt<=time);
  catalog.push({...t,posts});
 }
 if(!catalog.length||new Set(catalog.map(t=>t.id)).size!==catalog.length)throw Error('Empty or duplicate catalog');
 return {serverTime:time,revision,catalogRevision,catalog,live,online:0,generation:data.generation,metrics:data.metrics,totals:data.totals,lastPublication:data.lastPublication,
   story:{...story,recap:story.recap.filter(e=>e.publishAt<=time),events:story.events.filter(e=>e.updatedAt<=time)}};
}
async function request(url){
 const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(60000),cache:'no-store'});
 if(!res.ok)throw Error('HTTP '+res.status);return res;
}
export function publicMobile(raw,cutoff){
 const cursor=Math.min(raw.cursor,Math.floor(cutoff/1000)-1577836801);
 if(!Number.isSafeInteger(raw.cursor)||!Number.isSafeInteger(cursor)||cursor<=0||!Array.isArray(raw.items))throw Error('Invalid mobile feed');
 const items=[];
 for(const {time,path,tag,id,title,text} of raw.items){
  if(!Number.isSafeInteger(time)||!Number.isSafeInteger(id)||typeof path!=='string'||!/^\/[a-z]{1,12}\/thread\/\d+#p\d+$/.test(path)||
   (tag!=='e'&&tag!=='r'+id)||typeof title!=='string'||typeof text!=='string')throw Error('Invalid mobile item');
  if(time<=cursor)items.push({time,path,tag,id,title,text});
 }
 return {cursor,items};
}
export function pack(data,path,release){
 const {catalog,...state}=data;
 mkdirSync(path,{recursive:true});
 const parts=[];
 const save=(chunk)=>{
  const body=JSON.stringify(chunk);
  const hash=createHash('sha256').update(body).digest('hex').slice(0,24);
  writeFileSync(path+'/'+hash+'.json',body);
  parts.push(hash);
 };
 // Stable groups keep the archived portion reusable between visits.
 let block=[],bytes=0;
 for(const t of catalog.sort((a,b)=>a.id-b.id)){
   const size=Buffer.byteLength(JSON.stringify(t));
   if(bytes+size>650000&&block.length){save(block);block=[];bytes=0}
   block.push(t);bytes+=size;
 }
 if(block.length)save(block);
 const index={state,parts,count:catalog.length,release};
 writeFileSync(path+'/index.json',JSON.stringify(index));
 return index;
}
async function publish(){
 const local=process.argv[2];
 const fresh=clean(local?JSON.parse(readFileSync(local)):await (await request(origin+'/api/board?client=2')).json());
 let release;
 if(!local){
  const {version,code}=await (await request(origin+'/api/mobile?version=1')).json();
  if(!Number.isSafeInteger(code)||code<1||typeof version!=='string'||!/^\d+\.\d+\.\d+$/.test(version))throw Error('Invalid version');
  release={version,code};
  const result=await fetch('https://polnoch-ib.github.io/mirror/index.json?check='+Date.now(),{signal:AbortSignal.timeout(30000)});
  if(!result.ok&&result.status!==404)throw Error('Cannot verify published version');
  const prev=result.ok?await result.json():JSON.parse(readFileSync('../mirror/index.json'));
  if(!prev.count||!prev.state?.serverTime)throw Error('Invalid baseline');
  if(fresh.serverTime<prev.state.serverTime||fresh.catalog.length<prev.count||fresh.revision<prev.state.revision||Math.abs(Date.now()-fresh.serverTime)>900000)throw Error('Snapshot regressed or stale');
  if(process.env.GITHUB_EVENT_NAME==="schedule"&&result.ok&&release.code===prev.release?.code&&fresh.live.sequence===prev.state.live.sequence&&fresh.catalogRevision===prev.state.catalogRevision&&fresh.lastPublication===prev.state.lastPublication&&Math.floor((fresh.serverTime+10800000)/86400000)===Math.floor((prev.state.serverTime+10800000)/86400000)){
    console.log('No new posts');return;
  }
  const mobile=publicMobile(await (await request(origin+'/api/mobile')).json(),fresh.serverTime);
  mkdirSync('mirror',{recursive:true});
  writeFileSync('mirror/version.json',JSON.stringify(release));
  writeFileSync('mirror/mobile.json',JSON.stringify(mobile));
  const files=new Set(fresh.catalog.flatMap(t=>[t,...t.posts]).map(p=>p.image?.filename).filter(Boolean));
  for(const f of files){
   if(!/^[a-z0-9-]+[.]webp$/.test(f))throw Error('Invalid image');
   if(existsSync('images/'+f))continue;
   const img=Buffer.from(await (await request(origin+'/images/'+f)).arrayBuffer());
   if(img.length>4000000||img.toString('ascii',0,4)!=='RIFF'||img.toString('ascii',8,12)!=='WEBP')throw Error('Invalid WebP');
   writeFileSync('images/'+f,img);
  }
 }
 console.log(pack(fresh,'mirror',release).count+' public threads');
 if(!local)appendFileSync(process.env.GITHUB_OUTPUT,'updated=yes\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await publish();

