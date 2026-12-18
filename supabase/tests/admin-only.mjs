process.on('uncaughtException',error=>{console.error(error.message);process.exit(1);});
// Runs only in an isolated in-memory PostgreSQL instance; never connects to Supabase.
const {PGlite}=await import(process.env.PGLITE_TEST_MODULE??'@electric-sql/pglite');
import fs from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();
await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;`);
const dir=new URL('../migrations/',import.meta.url);
for(const name of fs.readdirSync(dir).filter(n=>n.endsWith('.sql')&&n<'202612180003').sort())await db.exec(fs.readFileSync(new URL(name,dir),'utf8'));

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
await assert.rejects(()=>save({...d,baseFare:3100}));await assert.rejects(()=>save({...d,ticketNumber:''}));
await assert.rejects(()=>save({...d,departureTimestamp:'2020-01-01T09:00:00+08:00'}),/before today/);
await assert.rejects(()=>save({...d,arrivalTimestamp:d.departureTimestamp}),/later than/);
await assert.rejects(()=>save({...d,baggageFee:100}),/No excess baggage/);
await assert.rejects(()=>save({...d,baseFare:2900.01}),/Over budget/);
await save({...d,baseFare:2900});await assert.rejects(()=>save());
await db.exec('select settle_travel_booking(id) from bookings');
await as('employee');assert.equal((await db.query('select booking_reference_pnr from bookings')).rows[0].booking_reference_pnr,'ABC123');
console.log('Admin-only handoff and access checks passed');await db.close();
