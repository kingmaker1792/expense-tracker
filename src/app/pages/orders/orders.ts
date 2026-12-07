import { Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { CakeOrder, ClientHistory, DeliveryExpenseInput, FirebaseDataService, OrderPayment, OrderPaymentMode, OrderProduct, OrderStatus, isCakeProduct, orderProducts } from '../../firebase-data.service';
import { LucideCakeSlice, LucideClock3, LucidePackage, LucidePlus, LucideReceiptIndianRupee, LucideWallet } from '@lucide/angular';
import { WhatsAppService, WhatsAppSettings, WHATSAPP_INTERNAL_TEST_NUMBER } from '../../whatsapp.service';

type OrderFilter = 'all' | OrderStatus | 'delivered-paid' | 'delivered-unpaid';
type OrderPeriod = 'current' | 'last1' | 'last3' | 'last6' | 'next1' | 'next3' | 'active' | 'overdue' | 'custom' | 'all';
type OrderColorFilter = 'all' | 'today' | 'future' | 'overdue' | 'past-due' | 'past-closed';
type ContactPickerNavigator = Navigator & { contacts?: { select(fields: string[], options: { multiple: boolean }): Promise<Array<{ name?: string[]; tel?: string[] }>> } };

@Component({ selector: 'app-orders', imports: [ReactiveFormsModule, LucideCakeSlice, LucideClock3, LucidePackage, LucidePlus, LucideReceiptIndianRupee, LucideWallet], templateUrl: './orders.html' })
export class Orders {
  private readonly fb = inject(FormBuilder); readonly data = inject(FirebaseDataService); private readonly whatsapp = inject(WhatsAppService);
  private readonly route = inject(ActivatedRoute);
  private modalReturnFocus:HTMLElement|null = null;
  readonly weights = Array.from({ length: 60 }, (_, index) => (index + 1) / 2);
  readonly productTypes = ['Regular cake', 'Custom cake', 'Theme cake', 'Tier cake', 'Cupcake', 'Brownie', 'Dessert box', 'Hamper', 'Bouquet'];
  readonly occasionOptions = ['Birthday', 'Anniversary', 'Engagement', 'Wedding', 'Bachelorette', 'Baby shower', 'Bridal shower', 'Housewarming', 'Graduation', 'Farewell', 'Festival', 'Corporate event', 'Celebration', 'Craving', 'Other'];
  readonly products = signal<OrderProduct[]>([]);
  readonly productsTouched = signal(false);
  readonly productTotal = computed(() => Math.round(this.products().reduce((sum, item) => sum + this.lineTotal(item), 0) * 100) / 100);
  isCakeProduct = isCakeProduct;
  orderProducts = orderProducts;
  lineTotal(item: OrderProduct): number { return Math.round(Number(item.quantity || 0) * Number(item.unitPrice || 0) * 100) / 100; }
  cakePricePerPound(item: OrderProduct): number { return Number(item.unitPrice || 0); }
  selectedProduct(type: string): boolean { return this.products().some(item => item.type === type); }
  toggleProduct(type: string, checked: boolean): void {
    this.products.update(items => checked ? [...items, { type, quantity: 1, unitPrice: 0, flavour: '', cakeMessage: '', bouquetType: '', hamperType: '', comment: '' }] : items.filter(item => item.type !== type));
  }
  updateProduct(type: string, field: keyof OrderProduct, value: string): void {
    this.products.update(items => items.map(item => {
      if (item.type !== type) return item;
      if (field === 'quantity' && isCakeProduct(type)) {
        const quantity = Number(value);
        return { ...item, quantity, unitPrice: quantity > 0 ? this.lineTotal(item) / quantity : 0 };
      }
      return { ...item, [field]: field === 'quantity' || field === 'unitPrice' ? Number(value) : value };
    }));
  }
  updateCakePrice(type: string, value: string): void {
    this.products.update(items => items.map(item => item.type === type ? { ...item, unitPrice: item.quantity > 0 ? Number(value) / item.quantity : 0 } : item));
  }
  productInvalid(item: OrderProduct): boolean {
    return !Number.isFinite(item.quantity) || item.quantity <= 0 || (!isCakeProduct(item.type) && !Number.isInteger(item.quantity)) || !Number.isFinite(item.unitPrice) || item.unitPrice <= 0 || (isCakeProduct(item.type) && !item.flavour.trim()) || (item.type === 'Bouquet' && !item.bouquetType.trim()) || (item.type === 'Hamper' && !item.hamperType?.trim());
  }
  productSummary(order: CakeOrder): string { return orderProducts(order).map(item => item.type).join(' + '); }
  productCsvDetails(order: CakeOrder): string {
    return orderProducts(order).map(item => [
      item.type,
      isCakeProduct(item.type) ? `${item.quantity} lb` : `${item.quantity} items`,
      `total ${this.lineTotal(item)}`,
      `${item.unitPrice} ${isCakeProduct(item.type) ? 'per lb' : 'per item'}`,
      item.flavour, item.cakeMessage, item.bouquetType, item.hamperType ?? '', item.comment,
    ].filter(Boolean).join(' / ')).join('; ');
  }
  readonly showForm = signal(false); readonly deliveryModal = signal(false); readonly editingId = signal<string|null>(null); readonly deleteTarget = signal<CakeOrder|null>(null); readonly paymentTarget = signal<CakeOrder|null>(null); readonly deliveryExpenseTarget = signal<CakeOrder|null>(null);
  readonly formDeliveryExpensePrompt = signal(false); readonly previousFormStatus = signal<OrderStatus>('Confirmed');
  readonly messagePreview = signal<{ content: string; recipient: string; canSend: boolean; reason: string } | null>(null);
  readonly messagePreviewLoading = signal(false); readonly messageTestCopy = signal(false); readonly messageSaving = signal(false);
  readonly internalTestNumber = WHATSAPP_INTERNAL_TEST_NUMBER;
  private pendingDelivery: ((decision: 'send' | 'reject', testCopy: boolean) => Promise<void>) | null = null;
  readonly highlightedOrder = signal<string|null>(null);
  readonly filter = signal<OrderFilter>('all'); readonly period = signal<OrderPeriod>('current'); readonly selectedMonth = signal(''); readonly toast = signal('');
  readonly locationFilter=signal<'all'|'Inside complex'|'Outside complex'>('all'); readonly referralFilter=signal<'all'|'yes'|'no'>('all'); readonly metricFilter=signal<'all'|'value'|'collected'|'due'>('all'); readonly colorFilter=signal<OrderColorFilter>('all');
  readonly hasFilters=computed(()=>this.period()!=='current'||!!this.selectedMonth()||this.filter()!=='all'||!!this.orderSearch().trim()||this.locationFilter()!=='all'||this.referralFilter()!=='all'||this.metricFilter()!=='all'||this.colorFilter()!=='all');
  readonly customStart = signal(''); readonly customEnd = signal(''); readonly orderSearch = signal('');
  readonly clientMode = signal<'existing'|'new'>('existing'); readonly clientSearch = signal(''); readonly clientPickerOpen = signal(false);
  readonly contactPickerSupported=typeof navigator!=='undefined' && !!(navigator as ContactPickerNavigator).contacts?.select;
  constructor() { this.route.queryParamMap.subscribe(params => { const view=params.get('view'); if(view==='active'||view==='overdue') this.setPeriod(view); else if(view==='all') this.setPeriod('all'); const location=params.get('location'); if(location==='Inside complex'||location==='Outside complex')this.locationFilter.set(location); if(params.get('referral')==='yes')this.referralFilter.set('yes'); }); }
  readonly clientMatches = computed(() => { const q=this.clientSearch().trim().toLocaleLowerCase(); return this.data.clients().filter(client=>!q||`${client.name} ${client.phone}`.toLocaleLowerCase().includes(q)).slice(0,8); });
  readonly filtered = computed(() => {
    const exactMonth=this.selectedMonth(); const period=this.period(); const range=period==='all'||period==='active'||period==='overdue'||period==='custom'?null:this.periodRange(period); const q=this.orderSearch().trim().toLocaleLowerCase();
    return this.data.orders().filter(o => { if(exactMonth) return o.dueDate.startsWith(exactMonth); if(period==='active') return o.status!=='Closed'; if(period==='overdue')return this.isOverdue(o); if(period==='custom') return (!this.customStart()||o.dueDate>=this.customStart())&&(!this.customEnd()||o.dueDate<=this.customEnd()); if(!range) return true; const date = new Date(`${o.dueDate}T00:00:00`); return date >= range.start && date <= range.end; })
      .filter(o => !q || `${o.customer} ${o.phone} ${o.occasion} ${orderProducts(o).map(item=>`${item.type} ${item.flavour} ${item.cakeMessage} ${item.bouquetType} ${item.hamperType??''} ${item.comment}`).join(' ')}`.toLocaleLowerCase().includes(q))
      .filter(o=>this.locationFilter()==='all'||o.location===this.locationFilter())
      .filter(o=>this.referralFilter()==='all'||o.residentReferral===(this.referralFilter()==='yes'))
      .filter(o=>this.metricFilter()==='all'||this.metricFilter()==='value'||this.metricFilter()==='collected'&&o.advancePaid>0||this.metricFilter()==='due'&&this.balance(o)>0)
      .filter(o=>{const color=this.colorFilter();if(color==='all')return true;const tone=this.orderTone(o);return color==='future'?tone==='soon'||tone==='future':color==='past-closed'?tone==='past-closed'&&o.dueDate<this.today():tone===color;})
      .filter(o => { const filter=this.filter(); if(filter==='all') return true; if(filter==='delivered-paid') return (o.status==='Delivered'||o.status==='Closed')&&this.balance(o)===0; if(filter==='delivered-unpaid') return o.status==='Delivered'&&this.balance(o)>0; return o.status===filter; }).sort((a,b) => {const today=this.today();const af=a.dueDate>=today,bf=b.dueDate>=today;return af&&bf?a.dueDate.localeCompare(b.dueDate):af?-1:bf?1:b.dueDate.localeCompare(a.dueDate);});
  });
  readonly filteredStats = computed(() => {
    const orders = this.filtered();
    return {
      openCount: orders.filter(order => order.status !== 'Closed').length,
      value: orders.reduce((sum, order) => sum + this.total(order), 0),
      collected: orders.reduce((sum, order) => sum + order.advancePaid, 0),
      due: orders.reduce((sum, order) => sum + this.balance(order), 0),
    };
  });
  readonly filteredPaymentSplit = computed(() => this.paymentSplit(this.filtered()));
  readonly overdueOrders = computed(() => this.data.orders().filter(order=>this.isOverdue(order)).sort((a,b)=>a.dueDate.localeCompare(b.dueDate)));
  readonly monthOptions = computed(() => [...new Set(this.data.orders().map(order=>order.dueDate.slice(0,7)).filter(key=>/^\d{4}-\d{2}$/.test(key)))].sort((a,b)=>b.localeCompare(a)).map(value=>({value,label:new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric'}).format(new Date(`${value}-01T00:00:00`))})));
  readonly rangeLabel = computed(() => { const exact=this.selectedMonth(); if(exact) return new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric'}).format(new Date(`${exact}-01T00:00:00`)); const period=this.period(); if(period==='active') return 'All active orders · Any date'; if(period==='overdue')return 'Overdue orders · Any month'; if(period==='all') return 'All order dates'; if(period==='custom') return this.customStart()||this.customEnd()?`${this.customStart()||'Beginning'} – ${this.customEnd()||'Today'}`:'Choose custom dates'; const {start,end}=this.periodRange(period); const fmt=new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric'}); return `${fmt.format(start)} – ${fmt.format(end)}`; });
  readonly form = this.fb.nonNullable.group({
    customer: ['', Validators.required], customerFirstName: ['', Validators.required], customerLastName: [''], phone: ['', [Validators.required, Validators.minLength(6), Validators.maxLength(20)]], address: [''], occasion: ['', Validators.required], occasionCustom: [''],
    flavour: [''], cakeType: [''], setup: ['Self pickup' as CakeOrder['setup'], Validators.required], deliveredBy: [''], deliveryMethod: ['Cab' as CakeOrder['deliveryMethod'], Validators.required], deliveryFeeType: ['Paid' as CakeOrder['deliveryFeeType'], Validators.required], deliveryBookedBy: ['Client' as CakeOrder['deliveryBookedBy'], Validators.required], deliveryCost: [0, Validators.min(0)],
    quantity: [1, [Validators.required, Validators.min(1)]], cakeWeight: [''], cakeMessage: [''], comment: ['', Validators.maxLength(1000)], showComment: [false],
    amount: [null as number | null, [Validators.required, Validators.min(0.01)]], advancePaid: [0, Validators.min(0)], paymentMode: ['' as OrderPaymentMode | ''], paymentDate: [this.today()], deliveryAmount: [0, Validators.min(0)], extraExpenses: [0, Validators.min(0)], deliveryExpense: [null as number | null, Validators.min(0)], deliveryExpenseDate: [this.today(), Validators.required], deliveryExpenseMode: ['GPay', Validators.required], deliveryExpensePaidBy: ['Sonam', Validators.required],
    dueDate: [this.today(), Validators.required], status: ['Confirmed' as OrderStatus, Validators.required],
    location: ['Outside complex' as CakeOrder['location'], Validators.required], residentReferral: [false],
  });
  readonly paymentForm = this.fb.nonNullable.group({ amount: [0, [Validators.required, Validators.min(0.01)]], date: [this.today(), Validators.required], type: ['Delivery' as OrderPayment['type'], Validators.required], mode: ['' as OrderPaymentMode | '', Validators.required] });
  readonly deliveryExpenseForm = this.fb.nonNullable.group({ amount: [null as number | null, [Validators.required, Validators.min(0)]], date: [this.today(), Validators.required], paymentMode: ['GPay', Validators.required], paidBy: ['Sonam', Validators.required] });

  paymentChangeAmount():number {
    const previous=this.editingId()?this.data.orders().find(order=>order.id===this.editingId())?.advancePaid??0:0;
    return Number(this.form.controls.advancePaid.value??0)-previous;
  }
  needsPaymentDetails():boolean { return this.paymentChangeAmount()!==0; }

  async save(message?: { decision: 'send' | 'reject'; testCopy: boolean }): Promise<void> {
    this.productsTouched.set(true);
    const products = this.products();
    const validProducts = products.length > 0 && products.every(item => !this.productInvalid(item));
    this.form.controls.amount.setValue(this.productTotal());
    const v=this.form.getRawValue();
    this.refreshRequiredFields();
    if(v.status==='Delivered'&&v.setup!=='Self pickup'&&v.deliveryExpense===null){this.openFormDeliveryExpensePrompt();return;}
    const firstProduct=products[0];
    const deliveryNeedsCost=v.setup==='Delivery'&&v.deliveryFeeType==='Paid'&&(v.deliveryMethod==='Delivery man'||v.deliveryBookedBy==='Us');
    if (this.form.invalid || !validProducts || (v.occasion==='Other' && !v.occasionCustom.trim()) || (v.setup !== 'Self pickup' && !v.address.trim()) || (v.setup === 'Delivery' && (!v.deliveredBy.trim() || (deliveryNeedsCost && Number(v.deliveryCost)<=0)))) { this.form.markAllAsTouched(); this.scrollToFirstInvalid(); this.notify('Please complete the highlighted fields.', true); return; }
    const trackedDeliveryCost=v.setup==='Delivery'&&v.deliveryFeeType==='Paid'?Number(v.deliveryCost):0; const includedDeliveryAmount=v.setup==='Delivery'&&v.deliveryFeeType==='Paid'&&(v.deliveryMethod==='Delivery man'||v.deliveryBookedBy==='Us')?trackedDeliveryCost:0; const total=Number(v.amount)+includedDeliveryAmount; const paid=Number(v.advancePaid); if(paid>total){this.notify('Paid amount cannot exceed the order total.',true);return;} const status:OrderStatus = (v.status === 'Delivered' || v.status === 'Closed') ? (paid >= total ? 'Closed' : 'Delivered') : v.status;
    const id=this.editingId(); const previous=id?this.data.orders().find(order=>order.id===id):undefined;
    if ((status==='Delivered'||status==='Closed') && !['Delivered','Closed'].includes(previous?.status??'Confirmed') && !message) {
      await this.openMessagePreview({ customer:v.customer, customerFirstName:v.customerFirstName, phone:v.phone, dueDate:v.dueDate, products, cakeType:firstProduct.type, quantity:firstProduct.quantity, cakeWeight:isCakeProduct(firstProduct.type)?`${firstProduct.quantity} lb`:'' }, async (decision,testCopy)=>this.save({decision,testCopy}),!id&&this.canRecordDeliveryConsent(v.phone)); return;
    }
    const payments:OrderPayment[]=[...(previous?.payments??[])]; const change=paid-(previous?.advancePaid??0); if(change!==0)payments.push({id:crypto.randomUUID(),amount:change,date:v.paymentDate,type:previous?'Correction':'Advance',mode:v.paymentMode as OrderPaymentMode}); const {paymentDate:_,paymentMode:__,deliveryExpenseDate:___,deliveryExpenseMode:____,deliveryExpensePaidBy:_____,occasionCustom:______,...orderValues}=v; const actualDeliveryExpense=v.setup==='Self pickup'?0:Number(v.deliveryExpense??0); const comment=v.comment.trim(); const savedPaymentMode=change!==0?v.paymentMode:previous?.paymentMode; const record={ ...orderValues, ...(savedPaymentMode?{paymentMode:savedPaymentMode}:{}), occasion:v.occasion==='Other'?v.occasionCustom.trim():v.occasion, id:id??'', phone:v.phone.trim(), comment, showComment:!!comment&&v.showComment, amount:Number(v.amount), products:products.map(item=>({...item})), advancePaid:paid, payments, deliveryAmount:includedDeliveryAmount, deliveryCost:trackedDeliveryCost, deliveryMethod:v.setup==='Delivery'?v.deliveryMethod:'Delivery man', deliveryFeeType:v.setup==='Delivery'?v.deliveryFeeType:'Free', deliveryBookedBy:v.setup==='Delivery'&&v.deliveryMethod!=='Delivery man'&&v.deliveryFeeType==='Paid'?v.deliveryBookedBy:v.deliveryMethod==='Delivery man'&&v.deliveryFeeType==='Paid'?'Us':'Client', deliveredBy:v.setup==='Delivery'?v.deliveredBy:'', extraExpenses:Number(v.extraExpenses), deliveryExpense:actualDeliveryExpense, cakeType:firstProduct.type, flavour:firstProduct.flavour, cakeMessage:firstProduct.cakeMessage, quantity:Math.max(1,firstProduct.quantity), cakeWeight:isCakeProduct(firstProduct.type)?`${firstProduct.quantity} lb`:'', status, ...(message?{deliveryMessageDecision:message.decision,deliveryMessageTestCopy:message.decision==='send'&&message.testCopy}:{}), ...(previous?.deliveryMessageDecision&&!message?{deliveryMessageDecision:previous.deliveryMessageDecision,deliveryMessageTestCopy:previous.deliveryMessageTestCopy??false}:{}) } as CakeOrder;
    const expense:DeliveryExpenseInput|undefined=(status==='Delivered'||status==='Closed')&&v.setup!=='Self pickup'?{amount:actualDeliveryExpense,date:v.deliveryExpenseDate,paymentMode:v.deliveryExpenseMode,paidBy:v.deliveryExpensePaidBy}:undefined;
    try { if(id) await this.data.updateOrder(record,expense); else { const {id:_,...newOrder}=record; await this.data.addOrder(newOrder,expense,{granted:true}); } this.notify(message?.decision==='send'?'Order saved. WhatsApp message queued.':id ? 'Order updated successfully.' : 'Cake order added successfully.'); this.closeForm(); } catch { this.notify('Unable to save order. Check Firebase access.', true); if(message) throw new Error('Order save failed.'); }
  }
  openNewOrder():void { this.modalReturnFocus=document.activeElement as HTMLElement; this.closeForm(); this.clientMode.set(this.data.clients().length?'existing':'new'); this.showForm.set(true); this.focusOrderDialog(); }
  edit(order:CakeOrder):void { this.modalReturnFocus=document.activeElement as HTMLElement; this.editingId.set(order.id); this.resetOrderForm(); this.showForm.set(true); this.focusOrderDialog(); }
  resetOrderForm():void {
    const order=this.data.orders().find(item=>item.id===this.editingId());
    this.products.set(order ? orderProducts(order).map(item=>({...item})) : []);
    this.productsTouched.set(false);
    const savedExpense=order?this.deliveryExpenseRecord(order):undefined;
    this.form.reset(order?{...order,customerFirstName:order.customerFirstName||this.nameParts(order.customer).firstName,customerLastName:order.customerLastName??this.nameParts(order.customer).lastName,occasion:this.occasionOptions.includes(order.occasion)?order.occasion:'Other',occasionCustom:this.occasionOptions.includes(order.occasion)?'':order.occasion,paymentMode:'',deliveryExpense:order.status==='Delivered'||order.status==='Closed'?savedExpense?.amount??this.deliveryExpenseValue(order):null,deliveryExpenseDate:savedExpense?.date??this.today(),deliveryExpenseMode:savedExpense?.paymentMode??'GPay',deliveryExpensePaidBy:savedExpense?.paidBy??'Sonam',paymentDate:this.today()}:this.defaults());
    this.previousFormStatus.set(order?.status??'Confirmed');
    this.refreshRequiredFields();
    this.clientMode.set(order?'new':this.data.clients().length?'existing':'new');
    this.clientSearch.set('');this.clientPickerOpen.set(false);
    document.querySelector<HTMLElement>('.order-editor-form')?.scrollTo({top:0,behavior:'smooth'});
  }
  private focusOrderDialog():void { requestAnimationFrame(()=>document.querySelector<HTMLElement>('.order-editor-close')?.focus({preventScroll:true})); }
  onFormStatusChange():void {const status=this.form.controls.status.value;if(status==='Delivered'&&this.form.controls.setup.value!=='Self pickup'&&this.previousFormStatus()!=='Delivered'&&this.previousFormStatus()!=='Closed'){this.openFormDeliveryExpensePrompt();return;}this.previousFormStatus.set(status);this.refreshRequiredFields();}
  canSelectClosed():boolean {return this.data.orders().some(order=>order.id===this.editingId()&&order.status==='Closed');}
  private openFormDeliveryExpensePrompt():void {const v=this.form.getRawValue();this.deliveryExpenseForm.reset({amount:v.deliveryExpense,date:v.deliveryExpenseDate,paymentMode:v.deliveryExpenseMode,paidBy:v.deliveryExpensePaidBy});this.refreshDeliveryExpenseRequiredFields();this.formDeliveryExpensePrompt.set(true);}
  closeDeliveryExpensePrompt():void {if(this.formDeliveryExpensePrompt()){this.form.controls.status.setValue(this.previousFormStatus());this.formDeliveryExpensePrompt.set(false);this.refreshRequiredFields();}this.deliveryExpenseTarget.set(null);}
  onOrderDialogKeydown(event:KeyboardEvent):void {
    if(event.key==='Escape'&&!this.deliveryModal()){event.preventDefault();this.closeForm();return;}
    if(event.key!=='Tab')return;
    const controls=[...document.querySelectorAll<HTMLElement>('.order-editor-dialog button, .order-editor-dialog input, .order-editor-dialog select, .order-editor-dialog textarea')].filter(item=>!item.hasAttribute('disabled')&&item.getClientRects().length>0);
    if(!controls.length)return;
    const first=controls[0],last=controls.at(-1);
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
  }
  requestRemove(order:CakeOrder):void { this.deleteTarget.set(order); }
  async confirmRemove():Promise<void> {
    const order=this.deleteTarget(); if(!order) return;
    this.deleteTarget.set(null);
    try { await this.data.deleteOrder(order.id); this.notify(`${order.customer}'s order deleted.`); }
    catch { this.notify('Unable to delete order.', true); }
  }
  closeForm():void { const wasOpen=this.showForm(); this.showForm.set(false); this.formDeliveryExpensePrompt.set(false); this.editingId.set(null); this.clientSearch.set(''); this.clientPickerOpen.set(false); this.form.reset(this.defaults()); this.products.set([]); this.productsTouched.set(false); this.previousFormStatus.set('Confirmed'); this.refreshRequiredFields(); if(wasOpen){const returnFocus=this.modalReturnFocus;this.modalReturnFocus=null;requestAnimationFrame(()=>{if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});});} }
  private nameParts(value:string):{firstName:string;lastName:string}{const [firstName,...rest]=value.trim().split(/\s+/);return {firstName:firstName||'',lastName:rest.join(' ')};}
  private normalizedWhatsappPhone(value:string):string {let digits=value.replace(/\D/g,'');if(digits.length===10)digits=`91${digits}`;if(digits.length===11&&digits.startsWith('0'))digits=`91${digits.slice(1)}`;return digits;}
  private canRecordDeliveryConsent(phone:string):boolean {const number=this.normalizedWhatsappPhone(phone);return !!number&&!this.data.clientProfiles().some(profile=>this.normalizedWhatsappPhone(profile.whatsappPhone||profile.phone)===number&&profile.whatsappConsent?.optedOut===true);}
  syncCustomerName():void {const first=this.form.controls.customerFirstName.value.trim(),last=this.form.controls.customerLastName.value.trim();this.form.controls.customer.setValue([first,last].filter(Boolean).join(' '));}
  updateClientSearch(event:Event):void { this.clientSearch.set((event.target as HTMLInputElement).value); this.form.patchValue({customer:'',customerFirstName:'',customerLastName:'',phone:'',address:''}); this.clientPickerOpen.set(true); }
  selectClient(client:ClientHistory):void { const profile=this.data.clientProfiles().find(item=>item.id===client.profileId);const parts=profile?.firstName?{firstName:profile.firstName,lastName:profile.lastName||''}:this.nameParts(client.name);this.form.patchValue({customer:client.name,customerFirstName:parts.firstName,customerLastName:parts.lastName,phone:client.phone,address:client.address,location:client.location,residentReferral:client.residentReferral}); this.clientSearch.set(`${client.name} · ${client.phone}`); this.clientPickerOpen.set(false); }
  useNewClient():void { const name=this.form.controls.customer.value?'':this.clientSearch().trim(); const parts=this.nameParts(name);this.clientMode.set('new'); this.clientPickerOpen.set(false); this.form.patchValue({customer:name,customerFirstName:parts.firstName,customerLastName:parts.lastName,phone:'',address:''}); }
  useExistingClient():void { this.clientMode.set('existing'); this.clientSearch.set(''); this.clientPickerOpen.set(false); this.form.patchValue({customer:'',customerFirstName:'',customerLastName:'',phone:'',address:''}); }
  async pickContact():Promise<void> { try { const contacts=await (navigator as ContactPickerNavigator).contacts?.select(['name','tel'],{multiple:false}); const contact=contacts?.[0]; if(contact){const parts=this.nameParts(contact.name?.[0]??'');this.form.patchValue({customer:[parts.firstName,parts.lastName].filter(Boolean).join(' '),customerFirstName:parts.firstName,customerLastName:parts.lastName,phone:contact.tel?.[0]??''});} } catch(error) { if(!(error instanceof DOMException)||error.name!=='AbortError')this.notify('Unable to open contacts on this device.',true); } }
  onSetupChange(event:Event):void { const value=(event.target as HTMLSelectElement).value as CakeOrder['setup']; this.form.controls.setup.setValue(value); if(value==='Delivery') this.deliveryModal.set(true); else { this.form.patchValue({deliveryAmount:0,deliveryCost:0,deliveredBy:'',deliveryMethod:'Delivery man',deliveryFeeType:'Free',deliveryBookedBy:'Client'}); this.deliveryModal.set(false); } this.refreshRequiredFields(); }
  refreshRequiredFields():void {
    const v=this.form.getRawValue();
    const required=(name:'address'|'cakeWeight'|'deliveredBy'|'deliveryExpense',enabled:boolean) => {
      const control=this.form.controls[name];
      control.setValidators(enabled?[Validators.required, ...(name==='deliveryExpense'?[Validators.min(0)]:[])]:name==='deliveryExpense'?[Validators.min(0)]:[]);
      control.updateValueAndValidity({emitEvent:false});
    };
    required('address',v.setup!=='Self pickup');
    required('cakeWeight',false);
    this.form.controls.occasionCustom.setValidators(v.occasion==='Other'?[Validators.required]:[]);
    this.form.controls.occasionCustom.updateValueAndValidity({emitEvent:false});
    required('deliveredBy',v.setup==='Delivery');
    required('deliveryExpense',this.needsDeliveryExpense(v.setup,v.deliveryMethod) && (v.status==='Delivered'||v.status==='Closed'));
    this.form.controls.deliveryCost.setValidators(v.setup==='Delivery'&&v.deliveryFeeType==='Paid'&&(v.deliveryMethod==='Delivery man'||v.deliveryBookedBy==='Us')?[Validators.required,Validators.min(1)]:[Validators.min(0)]);
    this.form.controls.deliveryCost.updateValueAndValidity({emitEvent:false});
    const recordingPayment=this.needsPaymentDetails();
    this.form.controls.paymentMode.setValidators(recordingPayment?[Validators.required]:[]);
    this.form.controls.paymentMode.updateValueAndValidity({emitEvent:false});
    this.form.controls.paymentDate.setValidators(recordingPayment?[Validators.required]:[]);
    this.form.controls.paymentDate.updateValueAndValidity({emitEvent:false});
    const expensePaidByUs=v.setup!=='Self pickup'&&(v.status==='Delivered'||v.status==='Closed')&&Number(v.deliveryExpense??0)>0;
    for(const name of ['deliveryExpenseDate','deliveryExpenseMode','deliveryExpensePaidBy'] as const){
      this.form.controls[name].setValidators(expensePaidByUs?[Validators.required]:[]);
      this.form.controls[name].updateValueAndValidity({emitEvent:false});
    }
  }
  refreshDeliveryExpenseRequiredFields():void {
    const expensePaidByUs=Number(this.deliveryExpenseForm.controls.amount.value??0)>0;
    for(const name of ['date','paymentMode','paidBy'] as const){
      this.deliveryExpenseForm.controls[name].setValidators(expensePaidByUs?[Validators.required]:[]);
      this.deliveryExpenseForm.controls[name].updateValueAndValidity({emitEvent:false});
    }
  }
  private scrollToFirstInvalid():void {
    requestAnimationFrame(()=>{
      const field=document.querySelector<HTMLElement>('.order-form-expanded .product-error, .order-form-expanded .field:has(.ng-invalid.ng-touched), .order-form-expanded .client-picker.field-error');
      field?.scrollIntoView({behavior:'smooth',block:'center'});
      field?.querySelector<HTMLElement>('input, select, textarea')?.focus({preventScroll:true});
    });
  }
  onDeliveryMethodChange():void { if(this.form.controls.deliveryMethod.value==='Delivery man') this.form.controls.deliveryBookedBy.setValue('Us'); this.refreshRequiredFields(); }
  onDeliveryFeeTypeChange():void { if(this.form.controls.deliveryFeeType.value==='Free'){ this.form.controls.deliveryCost.setValue(0); this.form.controls.deliveryBookedBy.setValue('Client'); } this.refreshRequiredFields(); }
  onDeliveryBookingChange():void { if(this.form.controls.deliveryBookedBy.value==='Client' && this.form.controls.deliveryCost.value<0) this.form.controls.deliveryCost.setValue(0); this.refreshRequiredFields(); }
  confirmDelivery():void { const paid=this.form.controls.deliveryFeeType.value==='Paid'; const needsCost=paid&&(this.form.controls.deliveryMethod.value==='Delivery man'||this.form.controls.deliveryBookedBy.value==='Us'); this.refreshRequiredFields(); if(!this.form.controls.deliveredBy.value.trim() || (needsCost&&this.form.controls.deliveryCost.value<=0)){ this.form.controls.deliveredBy.markAsTouched();this.form.controls.deliveryCost.markAsTouched();this.notify('Add who is delivering and the delivery cost when required.',true); return; } this.deliveryModal.set(false); }
  openPayment(order:CakeOrder):void {this.paymentTarget.set(order);this.paymentForm.reset({amount:this.balance(order),date:this.today(),type:order.status==='Delivered'?'Closing':order.status==='Ready'?'Delivery':'Advance',mode:''});}
  async recordPayment():Promise<void> {const order=this.paymentTarget();const value=this.paymentForm.getRawValue();if(!order||this.paymentForm.invalid||value.amount>this.balance(order)){this.paymentForm.markAllAsTouched();this.notify('Enter a valid amount, date and payment mode.',true);return;}try{await this.data.recordOrderPayment(order.id,{id:crypto.randomUUID(),amount:Number(value.amount),date:value.date,type:value.type,mode:value.mode as OrderPaymentMode});this.paymentTarget.set(null);this.notify(value.amount===this.balance(order)&&order.status==='Delivered'?'Payment recorded. Order closed.':'Payment recorded.');}catch{this.notify('Unable to record payment. Check the latest balance.',true);}}
  paymentTimeline(order:CakeOrder):OrderPayment[] {return [...(order.payments??[])].sort((a,b)=>a.date.localeCompare(b.date));}
  earlierPaid(order:CakeOrder):number {return Math.max(0,order.advancePaid-(order.payments??[]).reduce((sum,payment)=>sum+payment.amount,0));}
  private paymentSplit(orders:CakeOrder[]){const cash=orders.reduce((sum,order)=>sum+(order.payments??[]).filter(payment=>payment.mode==='Cash').reduce((paid,payment)=>paid+payment.amount,0),0);const total=orders.reduce((sum,order)=>sum+order.advancePaid,0);return {online:total-cash,cash};}
  setFilter(e: Event):void { this.filter.set((e.target as HTMLSelectElement).value as OrderFilter); }
  setPeriod(value: OrderPeriod):void { if(value==='active'||value==='overdue'){this.clearFilters();this.period.set(value);return;} this.period.set(value); this.selectedMonth.set(''); }
  setPeriodFromSelect(event:Event):void { this.setPeriod((event.target as HTMLSelectElement).value as OrderPeriod); }
  setExactMonth(event:Event):void { this.selectedMonth.set((event.target as HTMLSelectElement).value); }
  setCustomStart(event:Event):void { this.customStart.set((event.target as HTMLInputElement).value); this.period.set('custom'); this.selectedMonth.set(''); }
  setCustomEnd(event:Event):void { this.customEnd.set((event.target as HTMLInputElement).value); this.period.set('custom'); this.selectedMonth.set(''); }
  setOrderSearch(event:Event):void { this.orderSearch.set((event.target as HTMLInputElement).value); }
  setLocationFilter(event:Event):void { this.locationFilter.set((event.target as HTMLSelectElement).value as 'all'|'Inside complex'|'Outside complex'); }
  setReferralFilter(event:Event):void { this.referralFilter.set((event.target as HTMLSelectElement).value as 'all'|'yes'|'no'); }
  showMetric(metric:'active'|'value'|'collected'|'due'):void { this.clearFilters(); if(metric==='active')this.setPeriod('active'); else {this.setPeriod('all');this.metricFilter.set(metric);} this.scrollToOrders(); }
  showOverdueOrders():void { this.setPeriod('overdue'); this.scrollToOrders(); }
  setColorFilter(color:Exclude<OrderColorFilter,'all'>):void {if(this.colorFilter()===color){this.clearFilters();return;}this.clearFilters();this.period.set('all');this.colorFilter.set(color);this.scrollToOrders();}
  clearFilters():void { this.period.set('current');this.selectedMonth.set('');this.filter.set('all');this.orderSearch.set('');this.customStart.set('');this.customEnd.set('');this.locationFilter.set('all');this.referralFilter.set('all');this.metricFilter.set('all');this.colorFilter.set('all'); }
  private scrollToOrders():void { setTimeout(()=>document.querySelector('.data-panel')?.scrollIntoView({behavior:'smooth',block:'start'})); }
  exportOrders():void { const rows=this.filtered().map(order=>[order.dueDate,order.customer,order.phone,this.productSummary(order),this.productCsvDetails(order),order.setup,order.deliveryMethod,order.deliveryFeeType,order.deliveryBookedBy,order.deliveryCost,order.deliveryAmount,this.deliveryExpenseValue(order),this.total(order),order.advancePaid,this.balance(order),order.status,order.paymentMode??'Online',order.comment??'',order.showComment?'Yes':'No']); this.downloadCsv(`mannam-orders-${this.today()}.csv`,[['Date','Customer','Phone','Products','Product details','Fulfilment','Delivery method','Free/Paid','Booked by','Tracked delivery cost','Delivery income','Delivery/setup expense','Total','Paid','Due','Status','Payment mode','Comment','Show comment on card'],...rows]); }
  async setStatus(id:string,e:Event):Promise<void> {
    const order=this.data.orders().find(item=>item.id===id); if(!order)return;
    const select=e.target as HTMLSelectElement; const requested=select.value as OrderStatus;
    if(this.needsDeliveryExpense(order.setup,order.deliveryMethod)&&requested==='Delivered'){
      select.value=order.status;
      this.openDeliveryExpense(order);
      return;
    }
    if(requested==='Delivered') { select.value=order.status; await this.openMessagePreview(order, async(decision,testCopy)=>{
      const status=await this.data.updateOrderStatus(id,'Delivered',undefined,{decision,testCopy});
      this.notify(decision==='send'?'Order delivered. WhatsApp message queued.':status==='Closed'?'Delivered and fully paid — order closed.':'Order delivered.');
    }); return; }
    try { const status=await this.data.updateOrderStatus(id,requested); this.notify(status==='Closed'?'Delivered and fully paid — order closed.':'Order status updated.'); } catch { select.value=order.status; this.notify('Unable to update order status.', true); }
  }
  async confirmDeliveryExpense():Promise<void> {
    const order=this.deliveryExpenseTarget(); const value=this.deliveryExpenseForm.getRawValue();
    this.refreshDeliveryExpenseRequiredFields();
    if(this.deliveryExpenseForm.invalid||value.amount===null){this.deliveryExpenseForm.markAllAsTouched();return;}
    if(this.formDeliveryExpensePrompt()){this.form.patchValue({deliveryExpense:Number(value.amount),deliveryExpenseDate:value.date,deliveryExpenseMode:value.paymentMode,deliveryExpensePaidBy:value.paidBy});this.formDeliveryExpensePrompt.set(false);this.previousFormStatus.set('Delivered');this.refreshRequiredFields();return;}
    if(!order)return;
    if(order.status==='Delivered'||order.status==='Closed') {
      try { await this.data.updateOrderStatus(order.id,'Delivered',{amount:Number(value.amount),date:value.date,paymentMode:value.paymentMode,paidBy:value.paidBy}); this.deliveryExpenseTarget.set(null); this.notify('Delivery expense updated.'); }
      catch { this.notify('Unable to save the delivery expense.',true); }
      return;
    }
    this.deliveryExpenseTarget.set(null);
    await this.openMessagePreview(order, async(decision,testCopy)=>{
      const status=await this.data.updateOrderStatus(order.id,'Delivered',{amount:Number(value.amount),date:value.date,paymentMode:value.paymentMode,paidBy:value.paidBy},{decision,testCopy});
      this.notify(decision==='send'?'Expense saved. WhatsApp message queued.':status==='Closed'?'Expense saved. Order closed.':'Expense saved. Order delivered.');
    });
  }
  private async openMessagePreview(order: Pick<CakeOrder,'customer'|'customerFirstName'|'phone'|'dueDate'|'products'|'cakeType'|'quantity'|'cakeWeight'>, action:(decision:'send'|'reject',testCopy:boolean)=>Promise<void>, consentGrantedNow=false):Promise<void> {
    this.messagePreviewLoading.set(true); this.messageTestCopy.set(false); this.pendingDelivery=action;
    const formattedDate=new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'long',year:'numeric'}).format(new Date(`${order.dueDate}T00:00:00`));
    const products=this.whatsappProductSummary(order);
    try {
      const settings=await this.whatsapp.call<WhatsAppSettings>('whatsappGetSettings');
      const sender=await this.whatsapp.call<{sendReady:boolean;nameStatus:string}>('whatsappSenderStatus');
      const template=settings.deliveryTemplateId?(await this.whatsapp.templates()).find(item=>item.id===settings.deliveryTemplateId):undefined;
      const body=template?.components.find(item=>item.type==='BODY')?.text??'';
      const content=body.replace(/\{\{(\d+)\}\}/g,(_,index)=>({1:order.customerFirstName?.trim()||this.nameParts(order.customer).firstName,2:products,3:formattedDate})[Number(index) as 1|2|3]??'');
      const normalized=(value:string)=>this.normalizedWhatsappPhone(value);
      const matchingProfiles=this.data.clientProfiles().filter(item=>normalized(item.whatsappPhone||item.phone)===normalized(order.phone)||normalized(item.phone)===normalized(order.phone));
      const hasConsent=(item:typeof matchingProfiles[number])=>item.whatsappConsent?.optedIn===true&&item.whatsappConsent.delivery===true&&item.whatsappConsent.optedOut!==true&&!!item.whatsappConsent.date&&!!item.whatsappConsent.source;
      const name=order.customer.trim().toLocaleLowerCase();
      const profile=matchingProfiles.find(item=>item.name.trim().toLocaleLowerCase()===name&&hasConsent(item))??matchingProfiles.find(hasConsent);
      const consent=profile?.whatsappConsent;
      const reason=!settings.enabled?'WhatsApp is disabled in settings.':!settings.deliveryEnabled?'Turn on delivery messages in WhatsApp settings.':!template||template.status!=='APPROVED'?'Choose an approved delivery template in WhatsApp settings.':!sender.sendReady?'Meta has not approved the API sender display name yet. Delivery messages cannot be sent until approval.':!consentGrantedNow&&(!profile||!consent?.optedIn||!consent.delivery||consent.optedOut)?'This client needs both Opted in and Delivery updates enabled in WhatsApp settings.':'';
      this.messagePreview.set({content:content||'No approved delivery message is configured.',recipient:order.phone,canSend:!reason,reason});
    } catch { this.messagePreview.set({content:'Message preview is unavailable.',recipient:order.phone,canSend:false,reason:'Could not load WhatsApp settings. You can still mark the order delivered without sending.'}); }
    finally { this.messagePreviewLoading.set(false); }
  }
  private whatsappProductSummary(order:Pick<CakeOrder,'products'|'cakeType'|'quantity'|'cakeWeight'>):string {
    const cakeTypes=new Set(['Regular cake','Custom cake','Theme cake','Tier cake']);
    const items=order.products?.length?order.products:[{type:order.cakeType,quantity:cakeTypes.has(order.cakeType)?Number.parseFloat(order.cakeWeight):order.quantity}];
    return items.map(item=>`${item.type} (${Number(Number(item.quantity||1).toFixed(2))} ${cakeTypes.has(item.type)?'lb':'pcs'})`).join(', ').slice(0,1000);
  }
  closeMessagePreview():void { this.messagePreview.set(null); this.pendingDelivery=null; this.messageTestCopy.set(false); }
  async decideMessage(decision:'send'|'reject'):Promise<void> {
    const action=this.pendingDelivery; if(!action||this.messageSaving()||(decision==='send'&&!this.messagePreview()?.canSend))return;
    this.messageSaving.set(true);
    try { await action(decision,decision==='send'&&this.messageTestCopy()); this.closeMessagePreview(); }
    catch { this.notify('Unable to mark order delivered. Please try again.',true); }
    finally { this.messageSaving.set(false); }
  }
  openDeliveryExpense(order:CakeOrder):void {
    const saved=this.deliveryExpenseRecord(order);
    this.deliveryExpenseForm.reset({amount:saved?.amount??((order.status==='Delivered'||order.status==='Closed')?this.deliveryExpenseValue(order):null),date:saved?.date??this.today(),paymentMode:saved?.paymentMode??'GPay',paidBy:saved?.paidBy??'Sonam'});
    this.refreshDeliveryExpenseRequiredFields();
    this.deliveryExpenseTarget.set(order);
  }
  total(o:{amount:number;deliveryAmount:number}):number { return o.amount+o.deliveryAmount; }
  balance(o:{amount:number;deliveryAmount:number;advancePaid:number}):number { return Math.max(0,this.total(o)-o.advancePaid); }
  isPieceProduct(cakeType=this.form.controls.cakeType.value):boolean { return cakeType === 'Cupcake' || cakeType === 'Brownie'; }
  needsDeliveryExpense(setup:CakeOrder['setup'],_method:CakeOrder['deliveryMethod']):boolean { return setup!=='Self pickup'; }
  deliveryExpenseRecord(order:CakeOrder){return this.data.expenses().find(item=>item.id===`order-delivery-${order.id}`);}
  deliveryExpenseValue(order:CakeOrder):number { const saved=this.deliveryExpenseRecord(order);if(saved)return saved.amount;if(order.deliveryExpenseSynced)return 0;return Number(order.deliveryExpense??((order.status==='Delivered'||order.status==='Closed')&&order.setup==='Delivery'&&order.deliveryBookedBy==='Us'?order.deliveryCost:0))||0; }
  isOverdue(order:CakeOrder):boolean { return order.dueDate<this.today() && !['Delivered','Closed'].includes(order.status); }
  orderSize(order:Pick<CakeOrder,'cakeType'|'cakeWeight'|'quantity'>):string { return order.cakeType==='Hamper'?'':this.isPieceProduct(order.cakeType) ? `${order.quantity} piece${order.quantity===1?'':'s'}` : order.cakeWeight; }
  reminderOrders(daysAhead:number):CakeOrder[] {const dueDate=this.reminderDate(daysAhead);return this.data.orders().filter(order=>order.dueDate===dueDate&&['Confirmed','In progress','Ready'].includes(order.status)).sort((a,b)=>a.customer.localeCompare(b.customer));}
  jumpToOrder(order:CakeOrder):void {
    this.clearFilters();
    if (!order.dueDate.startsWith(this.reminderDate(0).slice(0,7))) this.selectedMonth.set(order.dueDate.slice(0,7));
    this.highlightedOrder.set(order.id);
    requestAnimationFrame(() => {
      const target=document.getElementById(`order-${order.id}`);
      target?.scrollIntoView({behavior:'smooth',block:'center'});
      target?.focus({preventScroll:true});
      setTimeout(() => { if(this.highlightedOrder()===order.id)this.highlightedOrder.set(null); },3000);
    });
  }
  private reminderDate(daysAhead:number):string {const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const values=Object.fromEntries(parts.map(part=>[part.type,part.value]));const date=new Date(Date.UTC(Number(values['year']),Number(values['month'])-1,Number(values['day'])+daysAhead));return date.toISOString().slice(0,10);}
  isSoon(date:string):boolean {const today=this.today();const end=new Date(`${today}T00:00:00`);end.setDate(end.getDate()+3);const until=`${end.getFullYear()}-${String(end.getMonth()+1).padStart(2,'0')}-${String(end.getDate()).padStart(2,'0')}`;return date>=today&&date<=until;}
  orderTone(order:CakeOrder):string{const today=this.today();if(order.dueDate<today){if(this.isOverdue(order))return 'overdue';if(order.status==='Closed')return 'past-closed';if(this.balance(order)>0)return 'past-due';return 'past-open';}if(order.status==='Closed')return 'past-closed';return order.dueDate===today?'today':this.isSoon(order.dueDate)?'soon':'future';}
  toneLabel(order:CakeOrder):string{switch(this.orderTone(order)){case 'today':return 'Due today';case 'soon':return 'Next 3 days';case 'future':return 'Future order';case 'overdue':return 'Overdue · not delivered';case 'past-closed':return 'Closed';case 'past-due':return 'Past · payment due';default:return 'Past · update status';}}
  currency(v:number):string { return new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(v); }
  formatPaymentDate(date:string):string {return new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric'}).format(new Date(`${date}T00:00:00`));}
  monthShort(date:string):string {return new Intl.DateTimeFormat('en-IN',{month:'short'}).format(new Date(`${date}T00:00:00`)).toUpperCase();}
  private defaults(){return {customer:'',customerFirstName:'',customerLastName:'',phone:'',address:'',occasion:'',occasionCustom:'',flavour:'',cakeType:'',setup:'Self pickup' as CakeOrder['setup'],deliveredBy:'',deliveryMethod:'Cab' as CakeOrder['deliveryMethod'],deliveryBookedBy:'Client' as CakeOrder['deliveryBookedBy'],deliveryFeeType:'Paid' as CakeOrder['deliveryFeeType'],deliveryCost:0,quantity:1,cakeWeight:'',cakeMessage:'',comment:'',showComment:false,amount:null,advancePaid:0,paymentMode:'' as OrderPaymentMode|'',paymentDate:this.today(),deliveryAmount:0,extraExpenses:0,deliveryExpense:null,deliveryExpenseDate:this.today(),deliveryExpenseMode:'GPay',deliveryExpensePaidBy:'Sonam',dueDate:this.today(),status:'Confirmed' as OrderStatus,location:'Outside complex' as CakeOrder['location'],residentReferral:false};}
  private today():string{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
  private periodRange(period:Exclude<OrderPeriod,'all'|'active'|'overdue'|'custom'>):{start:Date;end:Date}{ const now=new Date(); if(period==='current') return {start:new Date(now.getFullYear(),now.getMonth(),1),end:new Date(now.getFullYear(),now.getMonth()+1,0,23,59,59)}; if(period.startsWith('last')){const months=Number(period.slice(4));return {start:new Date(now.getFullYear(),now.getMonth()-months,1),end:new Date(now.getFullYear(),now.getMonth(),0,23,59,59)}} const months=period==='next1'?1:3; return {start:new Date(now.getFullYear(),now.getMonth()+1,1),end:new Date(now.getFullYear(),now.getMonth()+months+1,0,23,59,59)}; }
  private downloadCsv(filename:string,rows:(string|number)[][]):void { const csv=rows.map(row=>row.map(value=>`"${String(value).replace(/"/g,'""')}"`).join(',')).join('\r\n'); const url=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'})); const link=document.createElement('a'); link.href=url; link.download=filename; link.click(); URL.revokeObjectURL(url); }
  private notify(m:string,error=false):void { this.toast.set(`${error?'error':'success'}:${m}`); setTimeout(()=>this.toast.set(''),3000); }
}
