import {it,vi,expect} from 'vitest';
import {render,screen,fireEvent} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {GmailControls} from '../features/bookings/Gmail';
const invoke=vi.hoisted(()=>vi.fn());
vi.mock('../lib/supabase',()=>({supabase:{functions:{invoke}}}));
it('only sends the active link after recipient confirmation',async()=>{
 invoke.mockResolvedValue({data:{connected:true}});
 const token='a'.repeat(64);
 render(<QueryClientProvider client={new QueryClient()}><GmailControls url={'https://example.org/external/booking#'+token}/></QueryClientProvider>);
 const send=await screen.findByRole('button',{name:'Send to TMC'});
 expect(send).toBeDisabled();
 fireEvent.change(screen.getByLabelText('TMC email address'),{target:{value:'agency@example.org'}});
 fireEvent.click(send);
 expect(await screen.findByRole('dialog')).toHaveTextContent('agency@example.org');
 fireEvent.click(screen.getByText('Cancel'));
 expect(invoke).toHaveBeenCalledTimes(1);
 fireEvent.click(send);
 fireEvent.click(await screen.findByRole('button',{name:'Send email'}));
 expect(await screen.findByText(/Gmail accepted/)).toBeInTheDocument();
 expect(invoke).toHaveBeenLastCalledWith('gmail-agency',{body:{action:'send',to:'agency@example.org',token}});

});
