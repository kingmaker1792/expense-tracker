import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { FirebaseDataService, Expense } from '../../firebase-data.service';
import { Expenses } from './expenses';

describe('Expenses dialogs', () => {
  const expense: Expense = { id: 'one', name: 'Cake boxes', amount: 120, date: '2026-11-30', paymentMode: 'GPay', paidBy: 'Sonam', type: 'cake' };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Expenses],
      providers: [
        provideRouter([]),
        { provide: FirebaseDataService, useValue: {
          allExpenses: signal([expense]), trips: signal([]),
          frequentExpenses: signal({ cake: ['Cake boxes'], home: [] }),
        } },
      ],
    }).compileComponents();
  });

  it('opens and closes the add expense dialog', () => {
    const fixture = TestBed.createComponent(Expenses);
    fixture.detectChanges();
    const addButton = [...fixture.nativeElement.querySelectorAll('button')].find((button: HTMLButtonElement) => button.textContent?.includes('Add expense')) as HTMLButtonElement;
    addButton.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.expense-editor-dialog[aria-modal="true"]')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.expense-editor-dialog input[type="date"]')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.expense-editor-dialog p-select, .expense-editor-dialog p-datepicker')).toBeFalsy();
    for (let index = 0; index < 5; index++) fixture.detectChanges();
    (fixture.nativeElement.querySelector('.expense-editor-close') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.expense-editor-dialog')).toBeFalsy();
  });

  it('opens edit with the selected values and confirms delete separately', () => {
    const fixture = TestBed.createComponent(Expenses);
    fixture.detectChanges();
    fixture.componentInstance.edit(expense);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.expense-editor-dialog')).toBeTruthy();
    expect(fixture.componentInstance.form.controls.customName.value).toBe('Cake boxes');
    expect(fixture.componentInstance.form.controls.amount.value).toBe(120);
    fixture.componentInstance.closeForm();
    fixture.componentInstance.requestRemove(expense);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.confirm-modal[role="alertdialog"]')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.expense-editor-dialog')).toBeFalsy();
  });
});
