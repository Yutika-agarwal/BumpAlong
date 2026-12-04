// Rules, draw, handoff and event handlers.
// Every move goes through api.<name>. The public site's backend (Supabase) runs each move as a database function,
// so points and pickups can't be faked from the browser. The invite-only pilot has no server, so LOCAL does the same
// moves in the page, trusting the people who were invited.
async function sha(s){
  try{const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}
  catch(e){let h=5381;for(const c of s)h=((h<<5)+h+c.charCodeAt(0))>>>0;return h.toString(16).padStart(8,"0")}
}
const SYS_JOIN="Chat stays in the app. Phone numbers and links are hidden.";
const intId=(lid,uid)=>`${lid}__${String(uid).replace(/[^A-Za-z0-9_-]/g,"-")}`;
const holdId=l=>`hold_${l.id}_${l.round||0}`;
const newHold=(l,id,receiverId,backups)=>({id,listingId:l.id,giverId:l.giverId,receiverId,receiverName:nameOf(receiverId),backups,state:"offered",acceptBy:Date.now()+6*3600e3,slot:null,messages:[{sys:true,by:"",t:SYS_JOIN}],createdAt:Date.now()});
class UserError extends Error{}
const fail=m=>{throw new UserError(m)};
// Errors the database raises on purpose carry hint "bumpalong" and a message written for people.
const userMsg=err=>err instanceof UserError||(err&&err.hint==="bumpalong")?err.message:"That didn't go through. Try again.";

function quote(t){
  const m=S.me;
  if(m.received+CAP_W[t]>m.cap) return {ok:false,msg:`You've reached this month's limit of ${m.cap} items. It resets on the 1st.`};
  const cost=TIER_PTS[t];
  if(m.balance>=cost) return {ok:true,method:"points",cost};
  const k=ALLOW[t];
  if(k&&m[k]>0) return {ok:true,method:"allowance",cost:0};
  return {ok:false,msg:`You need ${cost} points for a ${t} item and you have ${m.balance}. Give something away to earn more.`};
}
function maskChat(t){
  const masked=t.replace(/\+?\(?\d[\d\s().-]{6,}\d/g,"[number hidden]").replace(/https?:\/\/\S+|www\.\S+/gi,"[link hidden]");
  if(/venmo|zelle|cash ?app|paypal|\$\s?\d/i.test(t)) return [{sys:true,by:"",t:"Payment requests aren't allowed. Bumpalong is free."}];
  const out=[{by:ME.id,t:masked.slice(0,500),at:Date.now()}];
  if(masked!==t) out.push({sys:true,by:"",t:"Phone numbers and links are hidden."});
  return out;
}

async function reopen(l){
  for(const i of D.interests.filter(x=>x.listingId===l.id)) await B.del("interests",i.id);
  await B.patch("listings",l.id,{status:"open",round:(l.round||0)+1,closes:l.mode==="First come"?null:Date.now()+12*3600e3});
}
async function closeHold(h,mode,resR,resG){
  const l=D.listings.find(x=>x.id===h.listingId); if(!l) return;
  const f=await B.get("holds",h.id); if(!f||f.state==="released"||f.state==="done") return;
  await B.patch("holds",h.id,{state:"released",result:resR,resultGiver:resG});
  const next=mode==="next"?(f.backups||[]).filter(id=>memberOf(id)):[];
  if(next.length){
    const id2=h.id+"_n";
    if(!(await B.get("holds",id2))) await B.set("holds",id2,newHold(l,id2,next[0],next.slice(1)));
  } else await reopen(l);
}
const LOCAL={
  async join(name,area){
    if(!(await B.get("members",ME.id))) await B.set("members",ME.id,{name,area,balance:300,reliability:80,floorSmall:2,floorMedium:1,received:0,cap:8,month:monthKey(),ledger:[{t:Date.now(),what:"Starting balance",amt:300}],joinedAt:Date.now()});
  },
  updateProfile:(name,area)=>B.patch("members",ME.id,{name,area}),
  refreshMonth:()=>B.patch("members",ME.id,{month:monthKey(),received:0,floorSmall:2,floorMedium:1}),
  // Deterministic draw: the same listing and round always produce the same order, so a retry can't change the winner.
  async runDraw(l){
    const hid=holdId(l);
    if(await B.get("holds",hid)){ if(l.status==="open") await B.patch("listings",l.id,{status:"drawn"}); return; }
    const seen=new Set(),el=[];
    for(const i of D.interests.filter(x=>x.listingId===l.id)){
      const m=memberOf(i.userId);
      if(!m||i.userId===l.giverId||seen.has(i.userId)||(m.reliability??80)<40||m.banned) continue;
      seen.add(i.userId);el.push(i.userId);
    }
    if(!el.length){await B.patch("listings",l.id,{closes:Date.now()+12*3600e3});return}
    const keys=await Promise.all(el.map(async id=>[id,await sha(`${l.id}:${l.round||0}:${id}`)]));
    keys.sort((a,b)=>a[1]<b[1]?-1:a[1]>b[1]?1:0);
    const order=keys.map(k=>k[0]);
    await B.set("holds",hid,newHold(l,hid,order[0],order.slice(1,4)));
    await B.patch("listings",l.id,{status:"drawn"});
  },
  async claim(l){
    const q=quote(tierOf(l)); if(!q.ok) fail(q.msg);
    const hid=holdId(l);
    if(await B.get("holds",hid)) return false;
    await B.set("holds",hid,newHold(l,hid,ME.id,[]));
    await B.patch("listings",l.id,{status:"drawn"});
    return true;
  },
  accept:h=>B.patch("holds",h.id,{state:"accepted"}),
  slot:(h,slot)=>B.patch("holds",h.id,{slot,messages:[...(h.messages||[]),{sys:true,by:"",t:`Pickup set for ${slot}.`}].slice(-100)}),
  async message(h,t){const f=await B.get("holds",h.id);if(f) await B.patch("holds",h.id,{messages:[...(f.messages||[]),...maskChat(t)].slice(-100)})},
  decline:h=>closeHold(h,"next","You passed. It went to the next person, with no penalty because you said so in time.",`${S.me.name} passed. It went to the next person.`),
  async cancel(h){await B.patch("members",ME.id,{reliability:Math.max(0,S.me.reliability-3)});await closeHold(h,"next","Cancelled early. Reliability -3. The item went to the next person.",`${S.me.name} cancelled. It went to the next person.`)},
  declineAtPickup:h=>closeHold(h,"reopen","Declined at pickup because it didn't match the listing. No points moved and no penalty.","The receiver said the item didn't match the listing. No points moved. Your listing is open again."),
  expire:h=>closeHold(h,"next","The time to accept ran out, so it went to the next person.","The time to accept ran out, so it went to the next person."),
  async confirm(h){
    const f=await B.get("holds",h.id),l=D.listings.find(x=>x.id===h.listingId);
    if(!f||f.state!=="accepted"||f.receiverId!==ME.id||!l) return "";
    const t=tierOf(l),q=quote(t); if(!q.ok) fail(q.msg);
    const m=S.me,patch={received:m.received+CAP_W[t],reliability:Math.min(100,m.reliability+3)};
    let note;
    if(q.method==="points"){patch.balance=m.balance-q.cost;note=`${q.cost} points spent.`}
    else{patch[ALLOW[t]]=m[ALLOW[t]]-1;note="Used your free allowance, no points spent."}
    patch.ledger=[...S.ledger,{t:Date.now(),what:(q.method==="points"?"Received: ":"Received with free allowance: ")+l.title,amt:-q.cost}].slice(-100);
    await B.patch("holds",h.id,{state:"done",result:`Handoff confirmed. ${note} Reliability +3.`,resultGiver:`Handoff confirmed. You earned ${TIER_PTS[t]} points.`});
    await B.patch("members",ME.id,patch);
    await B.patch("listings",l.id,{status:"done"});
    const g=await B.get("members",l.giverId);
    if(g) await B.patch("members",l.giverId,{balance:(g.balance||0)+TIER_PTS[t],ledger:[...(g.ledger||[]),{t:Date.now(),what:"Gave: "+l.title,amt:TIER_PTS[t]}].slice(-100)});
    return note;
  },
  moderate:()=>fail("Moderation needs the public site."),
  deleteAccount:null
};
const api=new Proxy({},{get:(_,k)=>B[k]||LOCAL[k]});

let maintaining=false;
async function maintain(){
  if(maintaining||!ME||!isLoaded()||!S.me) return;
  maintaining=true;
  try{
    const now=Date.now();
    if(S.me.month!==monthKey()) await api.refreshMonth();
    for(const l of D.listings){
      if(l.status==="open"&&l.mode!=="First come"&&l.closes&&l.closes<=now) await api.runDraw(l);
    }
    for(const h of S.holds){
      if(h.state==="offered"&&h.acceptBy&&h.acceptBy<now) await api.expire(h);
    }
  }catch(e){console.warn("maintain",e)}
  finally{maintaining=false}
}

let pendingRender=false;
function onData(){
  if(!ME||!isLoaded()) return;
  rebuild();
  maintain();
  const a=document.activeElement;
  // An empty chat box doesn't hold back new messages; anything half-typed does.
  const chatId=a&&a.id&&a.id.startsWith("msg-")?a.id:"";
  const typing=a&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)&&$("#main").contains(a)&&!(chatId&&!a.value);
  const giveDirty=view==="give"&&$("#g-title")&&($("#g-title").value||$("#g-desc").value);
  if(typing||giveDirty){pendingRender=true;renderNav();return}
  pendingRender=false;render();
  if(chatId){const el=document.getElementById(chatId);if(el)el.focus();const c=document.getElementById("chat-"+chatId.slice(4));if(c)c.scrollTop=c.scrollHeight}
}
document.addEventListener("focusout",()=>{if(pendingRender)setTimeout(()=>{if(pendingRender&&!document.activeElement.closest("#main")){pendingRender=false;if(ME&&isLoaded()){rebuild();render()}}},80)});

function gateHtml(){
  if(loadError) return `<div class="panel stack"><h2>Couldn't load</h2><div class="note warn">${esc(loadError)}</div></div>`;
  if(!bootDone) return `<div class="empty">Loading…</div>`;
  if(!ME) return B.signInHtml()+legalLine();
  if(!isLoaded()) return `<div class="empty">Loading your neighborhood…</div>`;
  const first=(ME.name||"").split(/\s+/)[0]||"";
  const last=((ME.name||"").split(/\s+/)[1]||"")[0];
  return `<div class="head"><div><h1>Welcome to Bumpalong</h1><p class="muted">Pick the name neighbors will see. First name and last initial works well. You start with 300 points.</p></div></div>
  <form class="panel" id="joinForm" novalidate><div class="fields">
  <div class="field"><label for="j-name">Display name</label><input id="j-name" maxlength="40" value="${esc(first+(last?" "+last+".":""))}" required></div>
  <div class="field"><label for="j-area">Neighborhood</label><input id="j-area" maxlength="60" placeholder="e.g. Maple Grove (no street address)"></div></div>
  <label class="check"><input type="checkbox" id="j-agree"> I'm 18 or older and agree to the <a href="terms.html" target="_blank">Terms</a> and <a href="privacy.html" target="_blank">Privacy Policy</a>.</label>
  <div id="j-msg"></div><button class="btn primary" type="submit">Join</button></form>`;
}

document.addEventListener("click",async e=>{
  const nav=e.target.closest("[data-nav]"); if(nav){e.preventDefault();go(nav.dataset.nav);return}
  const open=e.target.closest("[data-open]"); if(open){detailId=open.dataset.open;go("detail");return}
  if(e.target.closest('[data-act="dismissLost"]')){const d=lsGet("bumpalong-dismissed",[]);if(S.lastLost)d.push(S.lastLost.id);lsSet("bumpalong-dismissed",d);S.lastLost=null;render();return}
  const cp=e.target.closest("[data-catpick]"); if(cp){filter.cat=cp.dataset.catpick;render();window.scrollTo(0,0);return}
  const st=e.target.closest("[data-stage]"); if(st){filter.stage=st.dataset.stage;if(filter.stage&&filter.cat&&!CAT[filter.cat].stages.includes(filter.stage))filter.cat="";render();return}
  const chip=e.target.closest("[data-chip]"); if(chip){chip.setAttribute("aria-pressed",chip.getAttribute("aria-pressed")==="true"?"false":"true");return}
  const a=e.target.closest("[data-act]"); if(!a)return;
  const act=a.dataset.act,id=a.dataset.id;
  try{
    if(act==="signout"){await B.signOut();location.reload();return}
    if(act==="googleSignin"){await B.signInGoogle();return}
    if(!S.me) return;
    if(act==="saveSearch"){const label=(filter.q||filter.cat||"Everything");if(!S.saved.includes(label))S.saved.push(label);save();render();toast("Search saved on this device.");return}
    if(act==="askDelete"){confirmingDelete=true;render();return}
    if(act==="keepAccount"){confirmingDelete=false;render();return}
    if(act==="deleteAccount"){await api.deleteAccount();lsSet("bumpalong-saved",[]);lsSet("bumpalong-dismissed",[]);await B.signOut();location.reload();return}
    if(act==="moderate"){await api.moderate(a.dataset.col,id,a.dataset.hide==="1");toast(a.dataset.hide==="1"?"Hidden":"Restored");return}
    if(act==="takeDown"){await B.patch("listings",id,{status:"removed"});toast("Listing taken down");return}
    if(act==="interest"){
      const l=D.listings.find(x=>x.id===id); if(!l||l.giverId===ME.id) return;
      if(l.status!=="open"){toast("This one is no longer open.");return}
      const q=quote(tierOf(l)); if(!q.ok){toast(q.msg);return}
      if(l.mode==="First come"){const ok=await api.claim(l);toast(ok?"It's yours. Go to Pickups to accept.":"Someone just claimed it.");if(ok)go("pickups");return}
      const chips=[...document.querySelectorAll('#chipset [aria-pressed="true"]')].map(b=>b.dataset.chip);
      await B.set("interests",intId(l.id,ME.id),{listingId:l.id,userId:ME.id,chips,createdAt:Date.now()});
      toast("You're in the draw");return}
    if(act==="withdraw"){await B.del("interests",intId(id,ME.id));toast("Interest withdrawn, no penalty");return}
    const h=S.holds.find(x=>x.id===id);
    if(!h) return;
    if(act==="accept"){await api.accept(h);toast("Accepted. Pick a time.");return}
    if(act==="decline"){await api.decline(h);return}
    if(act==="slot"){await api.slot(h,a.dataset.slot);return}
    if(act==="cancel"){await api.cancel(h);return}
    if(act==="declineAtPickup"){await api.declineAtPickup(h);return}
    if(act==="gotit"){await api.confirm(h);toast("Enjoy it!");return}
  }catch(err){console.warn(err);toast(userMsg(err))}
});
document.addEventListener("input",e=>{
  if(e.target.id==="q"){filter.q=e.target.value;const pos=e.target.selectionStart;render();const q=$("#q");q.focus();q.setSelectionRange(pos,pos)}
});
document.addEventListener("change",e=>{
  if(e.target.id==="cat"){filter.cat=e.target.value;render()}
});
document.addEventListener("submit",async e=>{
  e.preventDefault();
  try{
  if(e.target.id==="signinForm"){const em=$("#si-email").value.trim();if(!em)return;$("#si-msg").innerHTML=`<div class="note info">${esc(await B.signIn(em))}</div>`;return}
  if(e.target.id==="joinForm"){
    const name=$("#j-name").value.trim().slice(0,40);
    if(!name){$("#j-msg").innerHTML=`<div class="note bad">Add a display name.</div>`;return}
    if(!$("#j-agree").checked){$("#j-msg").innerHTML=`<div class="note bad">Please confirm you're 18 or older and agree to the Terms and Privacy Policy.</div>`;return}
    await api.join(name,$("#j-area").value.trim().slice(0,60));
    return}
  if(!S.me) return;
  if(e.target.dataset.report){
    const [col,tid]=e.target.dataset.report.split("|"),f=e.target;
    const reason=[f.querySelector("select").value,f.querySelector("textarea").value.trim()].filter(Boolean).join(": ").slice(0,500);
    await B.set("reports",`${col}:${tid}:${ME.id}`,{reporterId:ME.id,targetCol:col,targetId:tid,reason,createdAt:Date.now()});
    f.closest("details").open=false;toast("Thanks. An organizer will take a look.");return}
  if(e.target.id==="profileForm"){
    const name=$("#p-name").value.trim().slice(0,40);
    if(!name){toast("Add a display name.");return}
    await api.updateProfile(name,$("#p-area").value.trim().slice(0,60));toast("Saved");return}
  if(e.target.id==="giveForm"){
    const r=checkGive(),box=$("#g-msg");
    if(r.errs.length){box.innerHTML=r.errs.map(x=>`<div class="note bad">${esc(x)}</div>`).join("");return}
    const id="L"+Date.now().toString(36)+Math.random().toString(36).slice(2,6),mode=$("#g-mode").value;
    try{
      await B.set("listings",id,{id,giverId:ME.id,title:r.title.slice(0,120),cat:r.cat,sub:r.sub,cond:$("#g-cond").value,size:$("#g-size").value.trim().slice(0,60),area:$("#g-area").value.trim().slice(0,60)||S.me.area||"",mode,closes:mode==="First come"?null:Date.now()+(+$("#g-window").value)*3600e3,pickup:$("#g-pickup").value,model:(($("#s-model")||{}).value||"").trim().slice(0,80),safety:r.badges,desc:$("#g-desc").value.trim().slice(0,1000),status:"open",round:0,tier:tierOf({cat:r.cat,sub:r.sub}),createdAt:Date.now()});
    }catch(err){box.innerHTML=`<div class="note bad">${esc(userMsg(err))}</div>`;return}
    box.innerHTML=r.warns.map(x=>`<div class="note warn">${esc(x)}</div>`).join("")+`<div class="note ok">Published. Neighbors can see it now.</div>`;
    $("#giveForm").reset();setTimeout(()=>{detailId=id;rebuild();go("detail")},900);
    return}
  if(e.target.id==="reqForm"){
    const what=$("#r-what").value.trim();
    if(!what){$("#r-msg").innerHTML=`<div class="note bad">Say what you need.</div>`;return}
    const ban=BANNED.find(([k])=>what.toLowerCase().includes(k));
    if(ban){$("#r-msg").innerHTML=`<div class="note bad">${esc(ban[1])}</div>`;return}
    const id="R"+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
    await B.set("requests",id,{id,whoId:ME.id,what:what.slice(0,120),size:$("#r-size").value.trim().slice(0,60),by:$("#r-by").value,area:S.me.area||"",createdAt:Date.now()});
    $("#reqForm").reset();toast("Request posted");return}
  const cid=e.target.dataset.chat;
  if(cid){
    const inp=$("#msg-"+cid);const t=inp.value.trim();if(!t)return;
    const h=S.holds.find(x=>x.id===cid);if(!h)return;
    inp.value="";
    await api.message(h,t);
    const c=$("#chat-"+cid);if(c)c.scrollTop=c.scrollHeight;
  }
  }catch(err){console.warn(err);toast(userMsg(err))}
});
setInterval(()=>{document.querySelectorAll("[data-closes]").forEach(el=>{el.textContent=fmtLeft(+el.dataset.closes-Date.now())})},30000);
setInterval(()=>{maintain()},30000);

(async()=>{
  render();
  try{ME=await B.init()}catch(e){ME=null;loadError=(e&&e.message)||"Could not start."}
  bootDone=true;
  if(!ME){render();return}
  render();
  COLS.forEach(c=>B.watch(c,rows=>{D[c]=rows;loaded[c]=true;onData()},err=>{loadError=(err&&err.message)||"Could not load shared data.";render()}));
})();
