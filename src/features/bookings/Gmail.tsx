import {Modal} from '../../components/ui';
import {Mail,Send} from 'lucide-react';
import {useEffect,useRef,useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {supabase} from '../../lib/supabase';

async function call(action:string,fields:Record<string,string>={}){
 const {data,error}=await supabase!.functions.invoke('gmail-agency',{body:{action,...fields}});
 if(error){
  const body=await error.context?.json?.().catch(()=>null);
  throw new Error(body?.error||'Gmail unavailable. Check your connection.');
 }
 return data;
}
function random(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('')}
export function GmailCallback(){
 const [message,setMessage]=useState('Checking Google authorization…');
 useEffect(()=>{
   const params=new URLSearchParams(location.search),state=params.get('state');
   history.replaceState(null,'',location.pathname);
   if(!state||!/^[a-f0-9]{64}$/.test(state)){setMessage('Invalid authorization. Return to the booking.');return}
   const channel=new BroadcastChannel('agency-'+state);
   channel.postMessage({code:params.get('code')});
   channel.close();
   setMessage('Return to the original booking tab to check the connection.');
   window.close();
 },[]);
 return <main><p>{message}</p></main>
}
export function GmailControls({url}:{url?:string}){
 const status=useQuery({queryKey:['agency-gmail'],queryFn:()=>call('status'),retry:false});
 const [to,setTo]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const [review,setReview]=useState(false);
 const cleanup=useRef(()=>{});
 useEffect(()=>()=>cleanup.current(),[]);
 async function run(task:()=>Promise<void>){
  setMessage('');setBusy(true);
  try{await task()}catch(error){setMessage((error as Error).message)}finally{setBusy(false)}
 }
 function connect(){
   const popup=window.open('about:blank','_blank','popup,width=560,height=740');
   if(!popup){setMessage('Allow pop-ups to connect Gmail.');return}
   void run(async()=>{
    const state=random(),verifier=random();
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier));
    const challenge=btoa(String.fromCharCode(...new Uint8Array(hash))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
    const {client_id,redirect_uri,scope}=status.data;
    const params=new URLSearchParams({client_id,redirect_uri,scope,state,response_type:'code',access_type:'offline',prompt:'consent select_account',code_challenge:challenge,code_challenge_method:'S256'});
    const code=await new Promise<string>((resolve,reject)=>{
     const channel=new BroadcastChannel('agency-'+state);
     const timer=setTimeout(()=>{cleanup.current();reject(Error('Connection timed out. Try again.'))},180000);
     cleanup.current=()=>{clearTimeout(timer);channel.close()};
     channel.onmessage=e=>{cleanup.current();if(e.data?.code)resolve(e.data.code);else reject(Error('Gmail permission declined.'))};
     popup.opener=null;
     popup.location.href='https://accounts.google.com/o/oauth2/v2/auth?'+params;
    });
    await call('connect',{code,verifier});await status.refetch();setMessage('Gmail connected.');
   });
 }
 if(!status.data)return <p>{status.error?'Gmail connection unavailable. You can still share a link manually.':'Checking Gmail…'}</p>;
 return <>
 {status.data.connected?<><strong>Gmail connected</strong>
 {url&&<><label className="field">TMC email address<input type="email" maxLength={254} autoComplete="off" value={to} disabled={busy} onChange={e=>{setMessage('');setTo(e.target.value)}}/></label>
 <button className="btn btn-primary" type="button" disabled={busy||!to.trim()} onClick={()=>{
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim())){
     setMessage('Enter a valid TMC email address.');
     return;
   }
   setMessage('');
   setReview(true);
 }}>Send to TMC</button>
 <Modal open={review} onOpenChange={setReview} title="Send booking link?"
   description="Check the recipient before sending. Anyone with this private link can submit booking details once.">
   <div className="agency-recipient"><Mail size={20} aria-hidden="true"/><div>TMC recipient<strong>{to.trim()}</strong></div></div>
   <div className="modal-actions">
     <button type="button" className="btn" onClick={()=>setReview(false)}>Cancel</button>
     <button type="button" className="btn btn-primary" disabled={busy||!review} onClick={()=>{
       const recipient=to.trim();
       setReview(false);
       void run(async()=>{
         await call('send',{to:recipient,token:new URL(url).hash.slice(1)});
         setMessage('Gmail accepted the message for '+recipient+'.');
       });
     }}><Send size={16} aria-hidden="true"/>Send email</button>
   </div>
 </Modal></>}
 <button type="button" className="btn" disabled={busy} onClick={()=>void run(async()=>{await call('disconnect');await status.refetch()})}>Disconnect Gmail</button>
 </>:<button type="button" className="btn" disabled={busy} onClick={connect}>Connect Gmail</button>}
 {busy&&<p role="status">Waiting for Gmail…</p>}
 {message&&<p role="status">{message}</p>}
 </>;
}
