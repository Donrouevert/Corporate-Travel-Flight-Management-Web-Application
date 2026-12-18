import {useState,type FormEvent} from 'react';
import {FlightDateRangePicker} from '../flights/FlightDateRangePicker';
import {FlightTimeRangePicker} from '../flights/FlightTimeRangePicker';
import {airlines} from '../../types/travel';
import {Input,Select} from '../../components/ui';
import {php,today} from '../../lib/format';
import {validateTicketOverrides,type Confirmation} from '../../lib/ticketing';
export function ConfirmationForm({budget,excess,external=false,busy,onSave}:{budget?:number;excess:number;external?:boolean;busy:boolean;onSave:(details:Confirmation,data:FormData)=>void}){
 const [carrier,setCarrier]=useState('');
 const [depart,setDepart]=useState(''),[arrive,setArrive]=useState('');
 const [start,setStart]=useState(''),[end,setEnd]=useState('');
 const [charges,setCharges]=useState({base:'',tax:'0',bag:'0'});
 const kg=excess??0;
 const amounts={baseFare:Number(charges.base),taxesAndFees:Number(charges.tax),baggageFee:kg>0?Number(charges.bag):0};
 const invalid=validateTicketOverrides(amounts,kg)[0];
 const total=[amounts.baseFare,amounts.taxesAndFees,amounts.baggageFee].reduce((sum,n)=>sum+Math.round(n*100),0);
 const balance=Math.round((budget??0)*100)-total;
 const departureTimestamp=depart+'T'+start+':00+08:00',arrivalTimestamp=arrive+'T'+end+':00+08:00';
 const complete=depart&&arrive&&start&&end&&charges.base&&charges.tax&&(kg<=0||charges.bag);
 const problem=invalid||(!external&&budget==null?'An approved budget is required.':
   !external&&balance<0?'Over budget by '+php(-balance/100)+'. Request a lower quote or return for revision.':
   depart&&depart<today()?'Departure cannot be before today in Manila.':
   depart&&arrive&&start&&end&&arrivalTimestamp<=departureTimestamp?'Arrival must be later than departure.':'');
 function submit(e:FormEvent<HTMLFormElement>){
   e.preventDefault();
   if(!complete||problem||depart<today())return;
   const data=new FormData(e.currentTarget),get=(key:string)=>String(data.get(key)??'').trim();
   onSave({tmcTravelConsultant:get('agency'),bookingReferencePnr:get('pnr').toUpperCase(),ticketNumber:get('ticket'),airline:get('airline'),flightNumber:get('flight'),departureTimestamp,arrivalTimestamp,...amounts},data);
 }
 return <form className="card approval-panel" onSubmit={submit}>
 {external&&<h2>Booking details</h2>}
 {Object.entries({agency:'External agency / consultant',pnr:'PNR (6 letters or digits)',ticket:'Ticket number'}).map(([name,label])=><Input key={name} name={name} label={label} required pattern={name==='pnr'?'[A-Za-z0-9]{6}':undefined}/>)}
 <div className="agency-carrier">
   <Select label="Airline" name={carrier==='other'?undefined:'airline'} required value={carrier} onChange={e=>setCarrier(e.target.value)}
     options={[{value:'',label:'Select airline'},...airlines.map(value=>({value,label:value})),{value:'other',label:'Other / multiple airlines'}]}/>
   {carrier==='other'&&<Input label="Airline names" name="airline" required/>}
 </div>
 <Input label="Flight number(s)" name="flight" required/>
 {external&&<h2>Flight schedule</h2>}
 <FlightDateRangePicker label="First departure date" required departure={depart} onChange={date=>{setDepart(date);if(!date||arrive<date)setArrive('');}}/>
 <FlightTimeRangePicker label="Departure" confirmed single required from={start} until="" onChange={setStart}/>
 <FlightDateRangePicker label="Final arrival date" required departure={arrive} minDate={depart||today()} onChange={setArrive}/>
 <FlightTimeRangePicker label="Arrival" confirmed single required from={end} until="" onChange={setEnd}/>
 {external&&<h2>Charges</h2>}
 {(['base','tax','bag'] as const).map(name=><Input key={name} name={name} type="number" min="0" step="0.01"
   label={{base:'Base fare',tax:'Taxes and fees',bag:'Excess baggage'}[name]+' (PHP)'}
   disabled={name==='bag'&&kg<=0} required={name!=='bag'||kg>0}
   hint={name==='bag'&&kg<=0?'No excess baggage requested. Return for revision to add baggage.':undefined}
   value={name==='bag'&&kg<=0?'0':charges[name]} onChange={e=>setCharges({...charges,[name]:e.target.value})}/>)}
 <div className="billing-preview" aria-live="polite">
 <div><span>Total charges</span><b>{invalid?'—':php(total/100)}</b></div>
 {!external&&<div><span>{balance<0?'Over budget':'Remaining budget'}</span><b>{invalid?'—':php(Math.abs(balance)/100)}</b></div>}
 </div>
 {external&&<><h2>Documents</h2><Input type="file" name="ticketFile" accept="application/pdf" required label="E-ticket PDF (up to 2 MB)"/><Input type="file" name="invoiceFile" accept="application/pdf" required label="Invoice PDF (up to 2 MB)"/></>}
 {problem&&<p role="alert" className="validation-errors">{problem}</p>}
 <button className="btn btn-primary" disabled={!complete||!!problem||busy}>{external?'Submit for Admin review':'Record confirmed ticket'}</button>
 </form>;
}
