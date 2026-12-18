import {it,expect,vi,afterEach} from 'vitest';
import {render,screen,cleanup} from '@testing-library/react';
import {QueryClientProvider,QueryClient} from '@tanstack/react-query';
import {AgencyPage} from '../features/bookings/Agency';
const rpc=vi.hoisted(()=>vi.fn());
vi.mock('../lib/supabase',()=>({supabase:{rpc}}));
afterEach(()=>{cleanup();vi.clearAllMocks();history.replaceState(null,'','/')});
function show(hash:string){
 history.replaceState(null,'','/external/booking#'+hash);
 render(<QueryClientProvider client={new QueryClient()}><AgencyPage/></QueryClientProvider>);
}
it('rejects malformed links without contacting the database',async()=>{
 show('bad');
 expect(await screen.findByRole('alert')).toHaveTextContent('Invalid booking link');
 expect(rpc).not.toHaveBeenCalled();
});
it('shows a scoped itinerary, requires both documents and hides internal budget data',async()=>{
 rpc.mockResolvedValue({data:{ref:'TEST-1',count:1,cabin:'Economy',kg:0,legs:[{origin:'MNL',destination:'CEB',date:'2040-01-01'}]}});
 show('a'.repeat(64));
 expect(await screen.findByText('MNL → CEB')).toBeInTheDocument();
 expect(screen.getByLabelText(/E-ticket PDF/)).toBeRequired();
 expect(screen.getByLabelText(/Invoice PDF/)).toBeRequired();
 expect(screen.queryByText('Remaining budget')).toBeNull();
 expect(screen.getByRole('button',{name:'Submit for Admin review'})).toBeDisabled();
});
