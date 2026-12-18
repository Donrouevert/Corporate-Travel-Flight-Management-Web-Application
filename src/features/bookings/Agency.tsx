import {GmailControls} from './Gmail';
import './agency.css';
import {useState} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {supabase} from '../../lib/supabase';
import {php} from '../../lib/format';
import type {Confirmation} from '../../lib/ticketing';
import type {TravelRequest} from '../../types/travel';
import {ConfirmationForm} from './ConfirmationForm';

async function rpc(name:string,args:Record<string,unknown>){
 if(!supabase)throw new Error('This link requires the cloud travel site.');
 const {data,error}=await supabase.rpc(name,args);
 if(error)throw new Error(error.message);
 return data;
}
async function pdf(input:FormDataEntryValue|null){
 if(!(input instanceof File)||input.size>2097152||await input.slice(0,5).text()!=='%PDF-')throw new Error('Select two valid PDF files up to 2 MB each.');
 return new Promise<string>((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve(String(reader.result).split(',')[1]);
  reader.onerror=()=>reject(new Error('Could not read the file.'));
  reader.readAsDataURL(input);
 });
}
const pht=(date:string)=>new Date(date).toLocaleString('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'})+' PHT';

export function AgencyPage(){
 const [secret]=useState(()=>location.hash.slice(1));
 const query=useQuery({queryKey:['agency-link'],retry:false,refetchOnWindowFocus:false,gcTime:0,queryFn:async()=>{
   if(!/^[a-f0-9]{64}$/.test(secret))throw new Error('Invalid booking link.');
   return rpc('agency_portal',{secret});
 }});
 const submit=useMutation({mutationFn:async({details,files}:{details:Confirmation;files:FormData})=>{
   const [ticket_pdf,invoice_pdf]=await Promise.all([pdf(files.get('ticketFile')),pdf(files.get('invoiceFile'))]);
   return rpc('agency_portal',{secret,details_in:details,ticket_pdf,invoice_pdf});
 },onSuccess:()=>history.replaceState(null,'',location.pathname)});
 const trip=query.data;
 return <main className="agency-page">
 <header className="agency-heading">
 <img width="145" src="/brand/unilever-wordmark.svg" alt="Unilever"/>
 <h1>Agency booking confirmation</h1></header>
 {submit.isSuccess?<section className="card" style={{padding:24}}><h2>Submitted for Admin review</h2><p>This link is now closed. You can close this window.</p></section>:
 query.error?<p role="alert">{query.error.message}</p>:!trip?<p>Checking link…</p>:<>
 <section className="agency-trip"><strong>{trip.ref}</strong><span>{trip.count} {Number(trip.count)===1?'traveler':'travelers'} · {trip.cabin}</span>
 {trip.legs.map((l:{origin:string;destination:string;date:string},idx:number)=><p key={idx}><b>{l.origin} → {l.destination}</b> · {l.date}</p>)}
 </section><p>Enter confirmed flights and PHP charges for all travelers and legs. Use Philippine time and check both PDFs before submitting.</p>
 <ConfirmationForm external excess={trip.kg} busy={submit.isPending} onSave={(details,files)=>submit.mutate({details,files})}/>
 {submit.isPending&&<p role="status">Uploading documents…</p>}
 {submit.error&&<p role="alert">{submit.error.message}</p>}</>}
 </main>;
}

function Files({id,admin}:{id:string;admin:boolean}){
 const download=useMutation({mutationFn:async(kind:string)=>{
   const data=await rpc('agency_document',{file_id:id,kind});
   if(!data)throw new Error('Document unavailable.');
   const blob=new Blob([Uint8Array.from(atob(data),ch=>ch.charCodeAt(0))],{type:'application/pdf'});
   const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download=kind+'.pdf';link.click();
   setTimeout(()=>URL.revokeObjectURL(link.href),30000);
 }});
 return <div className="role-shortcuts">{(admin?['ticket','invoice']:['ticket']).map(kind=><button type="button" className="btn" disabled={download.isPending} key={kind} onClick={()=>download.mutate(kind)}>Download {kind}</button>)}
 {download.error&&<p role="alert">{download.error.message}</p>}</div>;
}

export function VerifiedFiles({request:r,admin}:{request:TravelRequest;admin:boolean}){
 const {data}=useQuery({queryKey:['agency-verified',r.id,r.revision,r.tmcFulfillment?.ticketNumber],queryFn:()=>rpc('agency_verified',{rid:r.id})});
 return data?<Files id={data} admin={admin}/>:null;
}

export function AgencyLink({url,reference}:{url:string;reference:string}){
 const [copy,setCopy]=useState('Copy');
 async function copyLink(){
   try{await navigator.clipboard.writeText(url);setCopy('Copied')}
   catch{setCopy('Select and copy')}
 }
 const subject='Booking confirmation for '+reference;
 const body='Please submit the confirmed flight details, e-ticket and invoice for '+reference+' using this private link. It expires 48 hours after creation and accepts one submission. Please do not forward it.\r\n\r\n'+url;
 return <>
 <div className="agency-link-row">
 <a href={url} target="_blank" rel="noreferrer" aria-label="Private submission link">{url}</a>
 <button className="btn" type="button" onClick={copyLink} aria-live="polite">{copy}</button>
 </div>
 <a className="btn btn-primary" href={'mailto:?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(body)}>Email link to TMC</a>
 <small>Review the recipient and send from your email app.</small>
 </>;
}

export function AgencyAdmin({request:r}:{request:TravelRequest}){
 const client=useQueryClient(),[url,setUrl]=useState('');
 const key=['agency-status',r.id,r.revision];
 const query=useQuery({queryKey:key,queryFn:()=>rpc('agency_manage',{rid:r.id,action:'status'}),refetchOnWindowFocus:'always',refetchOnMount:'always',refetchInterval:q=>q.state.data?.id&&!q.state.data?.submitted?30000:false});
 const state=query.data,d:Confirmation|undefined=state?.details;
 const update=useMutation({mutationFn:(action:string)=>rpc('agency_manage',{rid:r.id,action,expected:state?.id??null}),
 onSuccess:async(result,action)=>{
   setUrl(result.token?location.origin+'/external/booking#'+result.token:'');
   if(action==='confirm')await client.invalidateQueries({queryKey:['requests']});
   else await query.refetch();
 }});
 const busy=update.isPending||query.isFetching;
 const action=(name:string,title:string)=><button type="button" className={name==='confirm'||name==='invite'?'btn btn-primary':'btn'} disabled={busy} onClick={()=>{
   if(name==='replace'&&!window.confirm('Discard this unverified submission and both PDFs? You will need to generate a new link.'))return;
   update.mutate(name);
 }}>{title}</button>;
 const sum=d?d.baseFare+d.taxesAndFees+d.baggageFee:0;
 return <>
 <h3>Agency submission</h3>
 {location.origin==='https://unilever-travel-ph.vercel.app'&&!d&&<GmailControls url={state?.id&&Date.parse(state.expires)>Date.now()?url:undefined}/>}
 {query.error?<p role="alert">{query.error.message}</p>:!state?<p>Loading…</p>:d?<>
 <p>Verify the agency’s documents and itinerary before confirming.</p>
 <div className="billing-preview">{Object.entries({'Agency':d.tmcTravelConsultant,'Airline':d.airline,'Flights':d.flightNumber,'PNR':d.bookingReferencePnr,'Ticket':d.ticketNumber,'Departure':pht(d.departureTimestamp),'Arrival':pht(d.arrivalTimestamp),'Fare':php(d.baseFare),'Taxes':php(d.taxesAndFees),'Baggage':php(d.baggageFee),'Total':php(sum),'Remaining':php((r.approvedBudgetPhp??0)-sum)}).map(([k,v])=><div key={k}><span>{k}</span><b style={{overflowWrap:'anywhere'}}>{v}</b></div>)}</div>
 <Files id={state.id} admin/>
 {action('confirm','Verify and confirm booking')}{action('replace','Discard and request correction')}
 </>:!state.id||Date.parse(state.expires)<=Date.now()?<>
 <p>After agreeing the fare, create a single-use link for the agency. It expires in 48 hours.</p>{action('invite','Create agency link')}
 </>:<>
 <p>Awaiting submission until {pht(state.expires)}. Share privately with the agency by email. Anyone with the link can submit once.</p>
 {url?<AgencyLink url={url} reference={r.reference}/>:<p>Lost the link? Revoke it and create another.</p>}
 {action('revoke','Revoke link')}</>}
 {query.error&&<button type="button" className="btn" disabled={busy} onClick={()=>void query.refetch()}>Retry connection</button>}
 {update.error&&<p role="alert">{update.error.message}</p>}</>;
}
