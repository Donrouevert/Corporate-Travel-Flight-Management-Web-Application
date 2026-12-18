import {it,expect,vi} from 'vitest';
import {render} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {toast} from 'sonner';
import {AgencyAlerts} from '../components/layout/AppShell';
vi.mock('sonner',()=>({toast:{success:vi.fn()}}));
it('refreshes the matching review once without announcing historical events',()=>{
 const client=new QueryClient(),invalidate=vi.spyOn(client,'invalidateQueries');
 const event={id:'1',timestamp:'2026-12-19',message:'Agency submission ready for review · TR-1',requestId:'r1'};
 const tree=(events:typeof event[])=><MemoryRouter><QueryClientProvider client={client}><AgencyAlerts events={events}/></QueryClientProvider></MemoryRouter>;
 const view=render(tree([event]));
 expect(toast.success).not.toHaveBeenCalled();
 const next={...event,id:'2',requestId:'r2'};
 view.rerender(tree([next,event]));
 view.rerender(tree([next,event]));
 expect(toast.success).toHaveBeenCalledOnce();
 expect(invalidate).toHaveBeenCalledWith({queryKey:['agency-status','r2']});
});
