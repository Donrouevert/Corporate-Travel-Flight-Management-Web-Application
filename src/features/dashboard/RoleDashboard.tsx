import {Link} from 'react-router-dom';
import {ArrowUpRight,ClipboardCheck,PlaneTakeoff,ShieldCheck,Ticket} from 'lucide-react';
import {useAuth} from '../../contexts/AuthContext';
import {useRequests} from '../../hooks/useTravel';
import {Badge,PageTitle,Loading,Empty,ErrorState} from '../../components/ui';
import {dateLabel,php,today} from '../../lib/format';

const content={
 REQUESTOR:{title:'My travel dashboard',description:'Plan your journey, follow approvals and manage your tickets.',queue:'My journeys',primary:'Plan a journey',path:'/bookings/new'},
 ADMIN:{title:'Travel administration',description:'Review requests, authorize spending and record external bookings.',queue:'Review and external bookings',primary:'Review requests',path:'/bookings?status=PENDING_ADMIN'},
};
export function RoleDashboard(){
 const {user}=useAuth(),{data:requests=[],isPending,error,refetch}=useRequests();const role=user.role==='ADMIN'?'ADMIN':'REQUESTOR',c=content[role];
 if(isPending)return <Loading fullPage layout="dashboard"/>;if(error)return <ErrorState error={error} retry={()=>void refetch()}/>;
 const intake=requests.filter(r=>r.status==='PENDING_ADMIN'),dispatch=requests.filter(r=>r.status==='APPROVED_FOR_TMC'),unbilled=requests.filter(r=>r.tmcFulfillment?.paymentStatus==='UNBILLED');
 const queue=(role==='ADMIN'?[...intake,...dispatch]:requests).slice().sort((a,b)=>role==='REQUESTOR'?b.createdAt.localeCompare(a.createdAt):a.createdAt.localeCompare(b.createdAt));
 const next=requests.filter(r=>r.status==='TICKETED'&&r.tripDetails.departureDate>=today()).sort((a,b)=>a.tripDetails.departureDate.localeCompare(b.tripDetails.departureDate))[0];
 const metrics:Record<keyof typeof content,Array<[string,string|number]>>={
  REQUESTOR:[['My requests',requests.length],['Needs my correction',requests.filter(r=>r.status==='CHANGES_REQUESTED').length],['Upcoming ticketed journeys',requests.filter(r=>r.status==='TICKETED'&&r.tripDetails.departureDate>=today()).length]],
  ADMIN:[['Awaiting review',intake.length],['External booking',dispatch.length],['Unreconciled bookings',unbilled.length]]
 };
 return <div className={'role-dashboard role-dashboard-'+role.toLowerCase()}><PageTitle eyebrow={(role==='ADMIN'?'ADMIN':'EMPLOYEE')+' WORKSPACE'} title={c.title} description={'Welcome, '+user.employeeName+'. '+c.description}/>
 <div className="workflow-strip"><span><ClipboardCheck size={17}/> Request</span><span>→</span><span><ShieldCheck size={17}/> Admin approval</span><span>→</span><span><Ticket size={17}/> External booking</span></div>
 <div className="payment-metrics role-metrics">{metrics[role].map(([label,value])=><div className="card" key={label}><div><small>{label}</small><strong>{value}</strong></div></div>)}</div>
 <div className="role-shortcuts"><Link className="btn btn-primary" to={c.path}><PlaneTakeoff size={17}/>{c.primary}</Link>{role==='REQUESTOR'&&<Link className="btn" to="/bookings?status=CHANGES_REQUESTED">Review corrections</Link>}{role==='ADMIN'&&<Link className="btn" to="/bookings?status=CHANGES_REQUESTED">Track returned requests</Link>}{role==='ADMIN'&&<><Link className="btn" to="/bookings?status=APPROVED_FOR_TMC">External bookings</Link><Link className="btn" to="/payments">Billing</Link></>}</div>
 {role==='REQUESTOR'&&<section className="card role-focus"><h3>My next journey</h3>{next?<><p><b>{next.tripDetails.itineraryLegs[0]?.origin} → {next.tripDetails.itineraryLegs.at(-1)?.destination}</b> · {dateLabel(next.tripDetails.departureDate)}</p><p>PNR: {next.tmcFulfillment?.bookingReferencePnr}</p><Link className="text-link" to={'/bookings/'+next.id}>View ticket or request rebooking <ArrowUpRight size={14}/></Link></>:<p className="muted">Your next confirmed trip will appear here after TMC issues the ticket.</p>}</section>}
 {role==='ADMIN'&&<section className="card role-focus"><h3>Intake checklist</h3><div className="role-checklist"><span>Employee and contact details</span><span>Cost center and policy compliance</span><span>Complete dates, itinerary and business justification</span></div><p className="muted">Return incomplete details for correction. Approve the purpose, spending limit and baggage charges before contacting the external agency.</p></section>}

 <section className="card"><div className="card-heading"><h3>{c.queue}</h3></div>{!queue.length?<Empty title="No requests waiting here" description={role==='REQUESTOR'?'Your submitted journeys will appear here.':'Requests assigned to this workflow stage will appear here.'}/>:<div className="table-scroll" tabIndex={0} aria-label="Role action queue"><table><thead><tr><th>REQUEST</th>{role!=='REQUESTOR'&&<th>TRAVELER</th>}<th>JOURNEY / DEPARTURE</th>{role==='ADMIN'&&<th>COST CENTER</th>}<th>STATUS</th><th/></tr></thead><tbody>{queue.map(r=><tr key={r.id}><td><Link className="request-ref" to={'/bookings/'+r.id}>{r.reference}</Link>{r.isRebooking&&<small>Rebooking revision</small>}</td>{role!=='REQUESTOR'&&<td>{r.requestor.employeeName}</td>}<td>{r.tripDetails.itineraryLegs.map(l=>l.origin).join(' → ')} → {r.tripDetails.itineraryLegs.at(-1)?.destination}<small>{dateLabel(r.tripDetails.departureDate)}</small></td>{role==='ADMIN'&&<td>{r.requestor.costCenterProjectCode}</td>}<td><Badge status={r.status}/></td><td><Link className="text-link" to={'/bookings/'+r.id}>{role==='REQUESTOR'&&r.status==='CHANGES_REQUESTED'?'Correct request':'Open'} <ArrowUpRight size={14}/></Link></td></tr>)}</tbody></table></div>}</section></div>;
}
