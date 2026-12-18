process.on('uncaughtException',error=>{console.error(error.message);process.exit(1);});
// Runs only in an isolated in-memory PostgreSQL instance; never connects to Supabase.
const {PGlite}=await import(process.env.PGLITE_TEST_MODULE??'@electric-sql/pglite');
import fs from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();
await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;`);
const dir=new URL('../migrations/',import.meta.url);
for(const name of fs.readdirSync(dir).filter(n=>n.endsWith('.sql')).sort())await db.exec(fs.readFileSync(new URL(name,dir),'utf8'));

const ids={employee:'00000000-0000-4000-8000-000000000001',manager:'00000000-0000-4000-8000-000000000002',admin:'00000000-0000-4000-8000-000000000003',tmc:'00000000-0000-4000-8000-000000000004'};
for(const [role,id] of Object.entries(ids)){await db.query('insert into auth.users values($1)',[id]);await db.query("insert into profiles(id,employee_id,employee_name,department_function,position,email_address,cost_center_project_code,role) values($1,$2,$2,'Operations','Staff','test@example.com','TEST-01',$3)",[id,role,role==='employee'?'REQUESTOR':role.toUpperCase()]);}
const flights=['00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000011'];
for(let i=0;i<2;i++){await db.query("insert into flight_schedules(id,airline,flight_number,origin,destination,travel_type,departure_timestamp,arrival_timestamp,base_fare,taxes_and_fees,baggage_allowance_kg,baggage_rate_per_kg) values($1,'Philippine Airlines',$2,$3,$4,'Domestic',$5,$6,3000,500,20,250)",[flights[i],'DEMO'+i,i?'CEB':'MNL',i?'MNL':'CEB',i?'2040-01-03 08:00+08':'2040-01-01 08:00+08',i?'2040-01-03 09:30+08':'2040-01-01 09:30+08']);await db.query("insert into flight_cabins values($1,'Economy',1000,1000)",[flights[i]]);}
const as=async(role)=>{await db.exec('reset role;set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[ids[role]]);};
async function request({excess=0,travelers=1,roundtrip=false,approved=true,authorized=false}={}){
 await as('employee');const result=await db.query(`insert into travel_requests(requestor_id,approving_manager_id,requestor,trip_details,flight_requirements,business_justification,requested_by_signature) values($1,$2,$3,$4,$5,'Quarterly customer planning','Employee') returning id`,[ids.employee,null,{departmentFunction:'Operations',position:'Staff',costCenterProjectCode:'TEST-01',contactNumber:'+63 917 555 0142'},{travelType:'Domestic',tripType:roundtrip?'Round Trip':'One-Way',purposeOfTravel:'Business Meeting',numberOfTravelers:travelers,itineraryLegs:[{origin:'MNL',destination:'CEB',date:'2040-01-01'},...(roundtrip?[{origin:'CEB',destination:'MNL',date:'2040-01-03'}]:[])],departureDate:'2040-01-01',preferredDepartureTime:'08:00',returnDate:roundtrip?'2040-01-03':undefined,preferredReturnTime:roundtrip?'08:00':undefined,destinationCountryCity:'Cebu'},{cabinClass:'Economy',excessBaggageKg:excess,baggageRequirement:excess?'Additional Baggage':'Standard'}]);const id=result.rows[0].id;
 return id;
}
const id=await request();
const decide=()=>db.query("select approve_travel_request($1,true,'Admin','Checked',false,3000)",[id]);
const d={bookingReferencePnr:'ABC123',ticketNumber:'123456',airline:'PAL',flightNumber:'PR123',tmcTravelConsultant:'External',departureTimestamp:'2040-01-01T08:00:00+08:00',arrivalTimestamp:'2040-01-01T09:00:00+08:00',baseFare:2400,taxesAndFees:100,baggageFee:0};
const save=(data=d)=>db.query('select record_external_ticket($1,$2)',[id,data]);
for(const role of ['employee','manager','tmc']){
 await as(role);await assert.rejects(decide);await assert.rejects(()=>save());
 if(role!=='employee')assert.equal((await db.query('select * from travel_requests')).rows.length,0);
}
await as('admin');await assert.rejects(()=>save());await decide();await assert.rejects(decide);

const manage=async(action,expected=null)=>(await db.query('select agency_manage($1,$2,$3) result',[id,action,expected])).rows[0].result;
const pdf=Buffer.from('%PDF-1.7\n%%EOF').toString('base64');
const send=(token,data=d,doc=pdf)=>db.query('select agency_portal($1,$2,$3,$4)',[token,data,doc,pdf]);
await assert.rejects(()=>save());
const old=await manage('invite');
const initial=await manage('status');await manage('revoke',initial.id);
await assert.rejects(()=>send(old.token));
const {token}=await manage('invite');
await db.exec('reset role;set role anon');
await assert.rejects(()=>manage('status'));
await assert.rejects(()=>send(token,{...d,baseFare:9999}));
await assert.rejects(()=>send(token,d,'bad'));
const mail=(op,payload=null)=>db.query("select agency_mail_backend($1,$2,$3) result",[ids.admin,op,payload]);
await assert.rejects(()=>mail('status'));
await as('admin');await assert.rejects(()=>mail('connect','forged'));
await db.exec('reset role;set role service_role');
await mail('connect','encrypted-fixture');
await assert.rejects(()=>mail('send','wrong-token'));
assert.equal((await mail('send',token)).rows[0].result.encrypted,'encrypted-fixture');
await assert.rejects(()=>mail('send',token),/wait 30 seconds/);
await mail('disconnect');await db.exec('reset role;set role anon');
await send(token);await assert.rejects(()=>send(token));
await as('admin');const alertCount=async()=> (await db.query("select id from travel_events where message like 'Agency submission ready for review · %'")).rows.length;
assert.equal(await alertCount(),1);
const pending=await manage('status');
const doc=async(kind)=>(await db.query('select agency_document($1,$2) pdf',[pending.id,kind])).rows[0].pdf;
assert.equal(await doc('invoice'),pdf);
await as('employee');assert.equal(await alertCount(),0);assert.equal(await doc('ticket'),null);await assert.rejects(()=>manage('confirm',pending.id));
await as('admin');await manage('confirm',pending.id);await assert.rejects(()=>manage('confirm',pending.id));
await as('employee');assert.equal(await doc('ticket'),pdf);assert.equal(await doc('invoice'),null);
assert.equal((await db.query('select agency_verified($1) id',[id])).rows[0].id,pending.id);
console.log('Agency handoff passed');await db.close();
