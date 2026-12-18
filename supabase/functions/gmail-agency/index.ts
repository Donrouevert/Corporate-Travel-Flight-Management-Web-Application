import {bookingEmail} from './email.ts';
import {createClient} from 'npm:@supabase/supabase-js@2';
const origin='https://unilever-travel-ph.vercel.app';
const redirect_uri=origin+'/gmail/callback';
const scope='https://www.googleapis.com/auth/gmail.send';
const client_id=Deno.env.get('GMAIL_CLIENT_ID')?.trim();
const client_secret=Deno.env.get('GMAIL_CLIENT_SECRET')?.trim();
const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
const enc=new TextEncoder();
const b64=(v:Uint8Array)=>btoa(String.fromCharCode(...v));
const base64url=(v:Uint8Array)=>b64(v).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
async function crypt(actor:string,value:string,encrypt:boolean){
 const key=await crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',enc.encode('agency-mail:'+client_secret)),{name:'AES-GCM'},false,['encrypt','decrypt']);
 const data=encrypt?enc.encode(value):Uint8Array.from(atob(value),c=>c.charCodeAt(0));
 const iv=encrypt?crypto.getRandomValues(new Uint8Array(12)):data.slice(0,12);
 const alg={name:'AES-GCM',iv,additionalData:enc.encode(actor)};
 if(encrypt)return b64(new Uint8Array([...iv,...new Uint8Array(await crypto.subtle.encrypt(alg,key,data))]));
 return new TextDecoder().decode(await crypto.subtle.decrypt(alg,key,data.slice(12)));
}
const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Cache-Control':'no-store'};
const reply=(body:object,status=200)=>Response.json(body,{headers,status});
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{headers});
 if(req.method!=='POST'||req.headers.get('origin')!==origin)return reply({error:'Use the production travel site.'},403);
 try{
 const jwt=req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
 if(!jwt)return reply({error:'Sign in again.'},401);
 const {data:{user}}=await db.auth.getUser(jwt);
 if(!user)return reply({error:'Sign in again.'},401);
 const backend=async(op:string,payload:string|null=null)=>db.rpc('agency_mail_backend',{actor:user.id,op,payload});
 const status=await backend('status');
 if(status.error)return reply({error:'Admin access required.'},403);
 if(!client_id||!client_secret)return reply({error:'Gmail credentials missing.'},503);
 const {action,code,verifier,token,to}=await req.json();
 if(action==='status')return reply({...status.data,client_id,redirect_uri,scope});
 if(action==='disconnect'){
   if((await backend('disconnect')).error)throw Error();
   return reply({ok:true});
 }
 const google=async(fields:Record<string,string>)=>{
   const res=await fetch('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({client_id,client_secret,...fields})});
   return res.ok?await res.json():null;
 };
 if(action==='connect'){
   if(typeof code!=='string'||typeof verifier!=='string'||!/^[a-f0-9]{64}$/.test(verifier))return reply({error:'Invalid authorization.'},400);
   const grant=await google({grant_type:'authorization_code',code,code_verifier:verifier,redirect_uri});
   if(!grant?.refresh_token||!grant.scope?.split(' ').includes(scope))return reply({error:'Grant Gmail send permission and retry.'},400);
   if((await backend('connect',await crypt(user.id,grant.refresh_token,true))).error)throw Error();
   return reply({ok:true});
 }
 if(action!=='send'||typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token)||typeof to!=='string'||to.length>254||!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(to))return reply({error:'Check the link and recipient.'},400);
 const {data,error}=await backend('send',token);
 if(error)return reply({error:error.message.includes('30 seconds')?'Wait 30 seconds before resending.':'Check the active link and Gmail connection.'},400);
 const auth=await google({grant_type:'refresh_token',refresh_token:await crypt(user.id,data.encrypted,false)});
 if(!auth?.access_token)return reply({error:'Reconnect Gmail and try again.'},400);
 const portal=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_ANON_KEY')!,{auth:{persistSession:false}});
 const {data:trip,error:tripError}=await portal.rpc('agency_portal',{secret:token});
 if(tripError||trip?.ref!==data.reference)return reply({error:'Unable to verify the booking summary. Check the active link.'},400);
 const message=bookingEmail(to,origin+'/external/booking#'+token,data.expires,trip);
 const sent=await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{method:'POST',headers:{Authorization:'Bearer '+auth.access_token,'Content-Type':'application/json'},body:JSON.stringify({raw:base64url(enc.encode(message))})});
 return sent.ok?reply({ok:true}):reply({error:'Gmail rejected the message. Check the sending account.'},400);
 }catch{return reply({error:'Gmail request failed. Check Sent before retrying.'},500)}
});
