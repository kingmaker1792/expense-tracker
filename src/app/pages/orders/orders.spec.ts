import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CakeOrder, FirebaseDataService } from '../../firebase-data.service';
import { Orders } from './orders';

describe('Order products and payments', () => {
  let savedOrder: Omit<CakeOrder, 'id'> | undefined;
  let existingOrders: WritableSignal<CakeOrder[]>;
  let statusUpdates: Array<{ id: string; status: string; expense?: unknown }>;
  beforeEach(async () => {
    savedOrder = undefined;
    statusUpdates = [];
    existingOrders = signal<CakeOrder[]>([]);
    await TestBed.configureTestingModule({
      imports: [Orders],
      providers: [
        provideRouter([]),
        { provide: FirebaseDataService, useValue: { orders: existingOrders, clients: signal([]), expenses: signal([]), addOrder: async (order: Omit<CakeOrder, 'id'>) => { savedOrder = order; }, updateOrderStatus: async (id: string, status: string, expense?: unknown) => { statusUpdates.push({ id, status, expense }); return 'Delivered'; } } },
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

  it('saves an order with zero advance without payment details', async () => {
    const orders = TestBed.createComponent(Orders).componentInstance;
    orders.form.patchValue({ customer: 'Test Client', customerFirstName: 'Test', phone: '9876543210', occasion: 'Birthday', advancePaid: 0, paymentMode: '' });
    orders.toggleProduct('Regular cake', true);
    orders.updateProduct('Regular cake', 'flavour', 'Vanilla');
    orders.updateCakePrice('Regular cake', '500');
    await orders.save();
    expect(savedOrder?.advancePaid).toBe(0);
    expect(savedOrder?.payments).toEqual([]);
    expect(savedOrder?.paymentMode).toBeUndefined();
    expect(savedOrder?.status).toBe('Confirmed');
  });

  it('requires mode for a real payment or correction, but not an unchanged paid total', () => {
    const orders = TestBed.createComponent(Orders).componentInstance;
    orders.form.controls.advancePaid.setValue(200);
    orders.refreshRequiredFields();
    expect(orders.form.controls.paymentMode.invalid).toBe(true);
    existingOrders.set([{ id: 'existing', advancePaid: 200, paymentMode: 'Cash' } as CakeOrder]);
    orders.editingId.set('existing');
    orders.refreshRequiredFields();
    expect(orders.form.controls.paymentMode.valid).toBe(true);
    orders.form.controls.advancePaid.setValue(250);
    orders.refreshRequiredFields();
    expect(orders.form.controls.paymentMode.invalid).toBe(true);
  });

  it('does not require expense payment details when delivery cost is zero', () => {
    const orders = TestBed.createComponent(Orders).componentInstance;
    orders.deliveryExpenseForm.patchValue({ amount: 0, date: '', paymentMode: '', paidBy: '' });
    orders.refreshDeliveryExpenseRequiredFields();
    expect(orders.deliveryExpenseForm.valid).toBe(true);
    orders.deliveryExpenseForm.controls.amount.setValue(100);
    orders.refreshDeliveryExpenseRequiredFields();
    expect(orders.deliveryExpenseForm.invalid).toBe(true);
  });

  it('lists dates with at least ten orders or ten thousand rupees in order value', () => {
    const orders = TestBed.createComponent(Orders).componentInstance;
    existingOrders.set([
      ...Array.from({ length: 10 }, (_, index) => ({ id: `count-${index}`, dueDate: '2026-12-10', customer: 'Client', phone: '9876543210', status: 'Closed', amount: 100, deliveryAmount: 0 } as CakeOrder)),
      { id: 'value', dueDate: '2026-12-11', customer: 'Client', phone: '9876543210', status: 'Closed', amount: 10000, deliveryAmount: 0 } as CakeOrder,
      { id: 'below', dueDate: '2026-12-09', customer: 'Client', phone: '9876543210', status: 'Closed', amount: 9999, deliveryAmount: 0 } as CakeOrder,
    ]);
    orders.setPeriod('all');
    expect(orders.highSalesDays()).toEqual([
      { date: '2026-12-11', orderCount: 1, sales: 10000 },
      { date: '2026-12-10', orderCount: 10, sales: 1000 },
    ]);
  });

  it('marks a pickup order delivered without opening a WhatsApp preview', async () => {
    const orders = TestBed.createComponent(Orders).componentInstance;
    existingOrders.set([{ id: 'pickup', status: 'Ready', setup: 'Self pickup', dueDate: '2026-12-12' } as CakeOrder]);
    const select = document.createElement('select');
    select.add(new Option('Delivered', 'Delivered'));
    select.value = 'Delivered';
    await orders.setStatus('pickup', { target: select } as unknown as Event);
    expect(statusUpdates).toEqual([{ id: 'pickup', status: 'Delivered', expense: undefined }]);
  });

  it('saves delivery expense and status in one direct update', async () => {
    const orders = TestBed.createComponent(Orders).componentInstance;
    const order = { id: 'delivery', status: 'Ready', setup: 'Delivery', deliveryMethod: 'Cab', dueDate: '2026-12-12' } as CakeOrder;
    existingOrders.set([order]);
    orders.openDeliveryExpense(order);
    orders.deliveryExpenseForm.patchValue({ amount: 0 });
    await orders.confirmDeliveryExpense();
    expect(statusUpdates).toHaveLength(1);
    expect(statusUpdates[0].id).toBe('delivery');
    expect(statusUpdates[0].status).toBe('Delivered');
    expect(statusUpdates[0].expense).toMatchObject({ amount: 0 });
    expect(orders.deliveryExpenseTarget()).toBeNull();
  });
});
