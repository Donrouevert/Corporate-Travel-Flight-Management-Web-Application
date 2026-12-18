import {it,expect,vi} from 'vitest';
import {render,screen,fireEvent} from '@testing-library/react';
import {ConfirmationForm} from '../features/bookings/ConfirmationForm';
import {airlines} from '../types/travel';

it('uses shared airline choices and submits only the active carrier field',()=>{
 render(<ConfirmationForm external busy={false} excess={0} onSave={vi.fn()}/>);
 const select=screen.getByRole('combobox',{name:/Airline/}) as HTMLSelectElement;
 expect(select).toBeInvalid();
 for(const name of airlines) expect(screen.getByRole('option',{name})).toBeInTheDocument();
 const values=()=>new FormData(select.form!).getAll('airline');
 fireEvent.change(select,{target:{value:'other'}});
 fireEvent.change(screen.getByLabelText(/Airline names/),{target:{value:'ANA / Cebu Pacific'}});
 expect(values()).toEqual(['ANA / Cebu Pacific']);
 fireEvent.change(select,{target:{value:airlines[0]}});
 expect(values()).toEqual([airlines[0]]);
});
