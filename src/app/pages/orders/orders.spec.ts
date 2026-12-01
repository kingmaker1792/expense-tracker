import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { FirebaseDataService } from '../../firebase-data.service';
import { Orders } from './orders';

describe('Order product pricing', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Orders],
      providers: [
        provideRouter([]),
        { provide: FirebaseDataService, useValue: { orders: signal([]), clients: signal([]) } },
      ],
    }).compileComponents();
  });

  it('keeps the entered cake price when the selected weight changes', () => {
    const orders = TestBed.createComponent(Orders).componentInstance;
    orders.toggleProduct('Regular cake', true);
    orders.updateProduct('Regular cake', 'flavour', 'Vanilla');
    orders.updateProduct('Regular cake', 'quantity', '2');
    orders.updateCakePrice('Regular cake', '1200');
    expect(orders.productTotal()).toBe(1200);
    expect(orders.cakePricePerPound(orders.products()[0])).toBe(600);

    orders.updateProduct('Regular cake', 'quantity', '1.5');
    expect(orders.productTotal()).toBe(1200);
    expect(orders.cakePricePerPound(orders.products()[0])).toBe(800);
  });

  it('adds hamper value and requires its type', () => {
    const orders = TestBed.createComponent(Orders).componentInstance;
    orders.toggleProduct('Hamper', true);
    orders.updateProduct('Hamper', 'quantity', '2');
    orders.updateProduct('Hamper', 'unitPrice', '350');
    expect(orders.productInvalid(orders.products()[0])).toBe(true);
    orders.updateProduct('Hamper', 'hamperType', 'Chocolate gift hamper');
    orders.updateProduct('Hamper', 'comment', 'Gold wrapping');
    expect(orders.productInvalid(orders.products()[0])).toBe(false);
    expect(orders.productTotal()).toBe(700);
  });
});
