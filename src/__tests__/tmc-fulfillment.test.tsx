import {cleanup,fireEvent,render,screen,within,waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {TicketPanel} from '../features/bookings/RequestDetail';
import {createSeedFlights,demoUsers,makeDraft} from '../db/seed';
import {php} from '../lib/format';
const mocks=vi.hoisted(()=>({useFlights:vi.fn(),issue:vi.fn(),quote:vi.fn(),saveFlight:vi.fn(),refetch:vi.fn()}));
vi.mock('../contexts/AuthContext',()=>({useAuth:()=>({user:demoUsers.find(u=>u.role==='ADMIN')!,cloud:true})}));
vi.mock('../db/repositories',()=>({repository:{recordExternal:mocks.issue,quote:mocks.quote,saveFlight:mocks.saveFlight}}));
vi.mock('../hooks/useTravel',()=>({useFlights:mocks.useFlights,useTravelMutation:(fn:()=>Promise<unknown>)=>({mutate:(input?:unknown,options?:{onSuccess?:(result:any)=>void})=>void Promise.resolve((fn as (input?:unknown)=>Promise<unknown>)(input)).then(result=>options?.onSuccess?.(result)),isPending:false,error:null})}));
beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-11-15T04:00:00Z'));mocks.issue.mockResolvedValue({});mocks.quote.mockResolvedValue({});mocks.saveFlight.mockImplementation(async f=>f);mocks.useFlights.mockReturnValue({data:createSeedFlights(),isPending:false,error:null,refetch:mocks.refetch});});
afterEach(()=>{cleanup();vi.useRealTimers();vi.clearAllMocks();});
function setup({roundtrip=false,excess=0,authorized=false}={}){const r=makeDraft();r.status='APPROVED_FOR_TMC';r.approvedBudgetPhp=150000;r.approval.approvedBySignature='Manager';r.approval.excessBaggageAuthorized=authorized;r.flightRequirements.excessBaggageKg=excess;if(roundtrip){r.tripDetails.tripType='Round Trip';r.tripDetails.itineraryLegs.push({origin:'CEB',destination:'MNL',date:'2026-11-23'});}render(<MemoryRouter><TicketPanel request={r}/></MemoryRouter>);return r;}
it('prepares a quote for both legs without automatically sending or recording anything',()=>{
 setup({roundtrip:true});
 const draft=screen.getByLabelText('Agency quotation request') as HTMLTextAreaElement;
 expect(draft.value).toContain('CEB to MNL');expect(draft.value).not.toContain('@');expect(mocks.issue).not.toHaveBeenCalled();
 expect(screen.getByRole('button',{name:'Copy quotation request'})).toBeInTheDocument();
});
it('requires agency references and explicit flight details',()=>{
 setup();const form=screen.getByRole('button',{name:'Record confirmed ticket'}).closest('form')!;
 expect(form.checkValidity()).toBe(false);
 for(const name of ['pnr','ticket','flight','airline','agency','base'])expect(form.querySelector('[name='+name+']')).toBeRequired();
});
it('shows the balance and prevents unsupported baggage fees',()=>{
 setup();fireEvent.change(screen.getByLabelText(/Base fare/),{target:{value:'1250'}});
 fireEvent.change(screen.getByLabelText(/Taxes and fees/),{target:{value:'1250'}});
 expect(screen.getByLabelText(/Excess baggage/)).toBeDisabled();
 expect(screen.getByText(php(147500))).toBeInTheDocument();
 fireEvent.change(screen.getByLabelText(/Base fare/),{target:{value:'148750.01'}});
 expect(screen.getByRole('alert')).toHaveTextContent('Over budget by');
});
it('uses the PHT calendar and disables yesterday',async()=>{
 setup();fireEvent.click(screen.getByRole('button',{name:/^First departure date:/}));
 const popup=await screen.findByRole('dialog');
 expect(within(popup).getByRole('button',{name:'14 Nov 2026'})).toBeDisabled();
 expect(within(popup).getByRole('button',{name:'15 Nov 2026'})).toBeEnabled();
});