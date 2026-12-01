import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink, RouterLinkActive } from '@angular/router';
import { FirebaseDataService } from '../../firebase-data.service';
import { WhatsAppIncoming, WhatsAppMessage, WhatsAppService, WhatsAppSettings, WhatsAppTemplate } from '../../whatsapp.service';

const NAV = [
  ['dashboard','Dashboard'],['send','Send message'],['bulk','Bulk messaging'],['festival','Festival wishes'],['templates','Message templates'],
  ['automated','Automated messages'],['scheduled','Scheduled messages'],['records','WhatsApp records'],['expenses','Expense report'],['settings','API settings']
] as const;
const FESTIVALS=['Diwali','Holi','Durga Puja','Dussehra','Eid','Christmas','New Year','Bengali New Year','Independence Day','Republic Day','Custom'];
@Component({selector:'app-whatsapp',imports:[FormsModule,RouterLink,RouterLinkActive],templateUrl:'./whatsapp.html',styleUrl:'./whatsapp.scss'})
export class WhatsApp implements OnInit {
  readonly data=inject(FirebaseDataService); readonly api=inject(WhatsAppService); readonly route=inject(ActivatedRoute);
  readonly nav=NAV; readonly festivals=FESTIVALS; readonly tab=signal('dashboard'); readonly busy=signal(false); readonly notice=signal('');
  readonly settings=signal<WhatsAppSettings>({enabled:false,mode:'test',deliveryEnabled:false,dailyBudget:0,monthlyBudget:0,utilityRate:0,marketingRate:0,currency:'INR',callbackUrl:'https://asia-south1-cognylync.cloudfunctions.net/whatsappWebhook'});
  readonly templates=signal<WhatsAppTemplate[]>([]); readonly messages=signal<WhatsAppMessage[]>([]); readonly campaigns=signal<Array<{id:string;name:string;status:string;queued:number;skipped:number;festival:string}>>([]);
  readonly incoming=signal<WhatsAppIncoming[]>([]);
  readonly selectedClient=signal(''); readonly selectedTemplate=signal(''); readonly parameters=signal(''); readonly scheduledAt=signal(''); readonly selectedIds=signal<string[]>([]); readonly clientSearch=signal('');
  readonly mediaUrl=signal('');
  readonly campaignName=signal(''); readonly festival=signal('Diwali'); readonly dateFrom=signal(''); readonly dateTo=signal(''); readonly statusFilter=signal(''); readonly recordSearch=signal('');
  readonly consentClient=signal(''); readonly consentPhone=signal(''); readonly consentSource=signal(''); readonly consentOptedIn=signal(false); readonly consentDelivery=signal(false); readonly consentMarketing=signal(false); readonly consentOptedOut=signal(false);
  readonly isAdmin=computed(()=>this.data.user()?.email==='manmohan531993@gmail.com');
  readonly eligibleClients=computed(()=>this.data.clients().filter(client=>{const q=this.clientSearch().toLowerCase().trim();const profile=this.data.clientProfiles().find(item=>item.id===client.profileId);const consent=profile?.whatsappConsent;return !!client.profileId&&!!consent?.optedIn&&!consent.optedOut&&!!consent.date&&!!consent.source&&(!q||`${client.name} ${client.phone}`.toLowerCase().includes(q));}));
  readonly approvedTemplates=computed(()=>this.templates().filter(item=>item.status==='APPROVED'));
  readonly filteredMessages=computed(()=>this.messages().filter(item=>{
    const q=this.recordSearch().toLowerCase().trim();return (!this.statusFilter()||item.status===this.statusFilter())&&(!this.dateFrom()||item.scheduledAt.slice(0,10)>=this.dateFrom())&&(!this.dateTo()||item.scheduledAt.slice(0,10)<=this.dateTo())&&(!q||`${item.clientName} ${item.phone} ${item.templateName} ${item.orderId} ${item.content}`.toLowerCase().includes(q));
  }));
  readonly stats=computed(()=>{const all=this.filteredMessages();return {total:all.length,today:all.filter(item=>item.sentDay===this.today()).length,delivered:all.filter(item=>item.status==='Delivered').length,read:all.filter(item=>item.status==='Read').length,failed:all.filter(item=>item.status==='Failed').length,pending:all.filter(item=>item.status==='Pending'||item.status==='Processing').length,scheduled:all.filter(item=>item.status==='Scheduled').length,cost:all.filter(item=>!!item.sentDay).reduce((sum,item)=>sum+Number(item.estimatedCost||0),0)};});
  readonly canSend=computed(()=>this.settings().enabled&&!!this.selectedTemplate());
  constructor(){this.route.paramMap.subscribe(params=>this.tab.set(params.get('section')||'dashboard'));this.route.queryParamMap.subscribe(params=>this.recordSearch.set(params.get('q')||''));}
  async ngOnInit():Promise<void>{await this.refresh();}
  async refresh():Promise<void>{this.busy.set(true);try{const [settings,templates,messages,campaigns,incoming]=await Promise.all([this.api.call<WhatsAppSettings>('whatsappGetSettings'),this.api.templates(),this.api.list<WhatsAppMessage>('whatsappMessages'),this.api.campaigns(),this.api.incoming()]);this.settings.set(settings);this.templates.set(templates);this.messages.set(messages);this.campaigns.set(campaigns);this.incoming.set(incoming);}catch(error){this.show(error,true);}finally{this.busy.set(false);}}
  async action<T>(name:string,payload:object,success:string):Promise<T|undefined>{this.busy.set(true);try{const result=await this.api.call<T>(name,payload);this.show(success);await this.refresh();return result;}catch(error){this.show(error,true);return undefined;}finally{this.busy.set(false);}}
  show(value:unknown,error=false):void{const message=typeof value==='string'?value:String((value as {message?:string})?.message||value);this.notice.set(`${error?'error':'ok'}:${message}`);setTimeout(()=>this.notice.set(''),6000);}
  async saveSettings():Promise<void>{await this.action('whatsappSaveSettings',this.settings(),'Settings saved.');}
  async testConnection():Promise<void>{const result=await this.action<{number:string;verifiedName:string}>('whatsappTestConnection',{},'Meta connection succeeded.');if(result)this.show(`Connected: ${result.verifiedName} · ${result.number}`);}
  async sendTest():Promise<void>{const result=await this.action<{recipientLastFour:string}>('whatsappSendTest',{},'Test message sent to Meta.');if(result)this.show(`Meta accepted test message to number ending ${result.recipientLastFour}. Check its delivery in WhatsApp records.`);}
  async syncTemplates():Promise<void>{await this.action('whatsappSyncTemplates',{},'Templates synchronized from Meta.');}
  async send():Promise<void>{if(!this.selectedClient()||!this.selectedTemplate()){this.show('Select a client and approved template.',true);return;}await this.action('whatsappQueueMessage',{clientId:this.selectedClient(),templateId:this.selectedTemplate(),parameters:this.parameterList(),mediaUrl:this.mediaUrl(),scheduledAt:this.scheduleIso()},'Message queued.');}
  async queueCampaign():Promise<void>{if(!this.campaignName().trim()||!this.selectedIds().length||!this.selectedTemplate()){this.show('Enter a campaign name, template and recipients.',true);return;}const result=await this.action<{queued:number;skipped:unknown[]}>('whatsappQueueCampaign',{name:this.campaignName(),festival:this.tab()==='festival'?this.festival():'',clientIds:this.selectedIds(),templateId:this.selectedTemplate(),parameters:this.parameterList(),mediaUrl:this.mediaUrl(),scheduledAt:this.scheduleIso()},'Campaign created.');if(result)this.show(`${result.queued} queued · ${result.skipped.length} skipped.`);}
  async cancelCampaign(id:string):Promise<void>{if(!confirm('Cancel all unsent messages in this campaign?'))return;await this.action('whatsappCancelCampaign',{id},'Campaign cancelled.');}
  async retry(id:string):Promise<void>{await this.action('whatsappRetryMessage',{id},'Message queued for retry.');}
  async useDeliveryTemplate(id:string):Promise<void>{await this.action('whatsappSetDeliveryTemplate',{id},'Delivery template selected.');}
  selectAll():void{const ids=this.eligibleClients().filter(client=>!!client.profileId).map(client=>client.profileId!);this.selectedIds.set(ids);}
  toggleClient(id:string):void{this.selectedIds.update(ids=>ids.includes(id)?ids.filter(item=>item!==id):[...ids,id]);}
  chooseConsentById(id:string):void{this.consentClient.set(id);const client=this.data.clientProfiles().find(item=>item.id===id);const consent=client?.whatsappConsent;this.consentPhone.set(client?.whatsappPhone||client?.phone||'');this.consentSource.set(consent?.source||'');this.consentOptedIn.set(!!consent?.optedIn);this.consentDelivery.set(!!consent?.delivery);this.consentMarketing.set(!!consent?.marketing);this.consentOptedOut.set(!!consent?.optedOut);}
  async saveConsent():Promise<void>{if(!this.consentClient()||!this.consentSource().trim()){this.show('Choose a saved client and record where consent came from.',true);return;}await this.action('whatsappUpdateConsent',{clientId:this.consentClient(),whatsappPhone:this.consentPhone(),source:this.consentSource(),optedIn:this.consentOptedIn(),delivery:this.consentDelivery(),marketing:this.consentMarketing(),optedOut:this.consentOptedOut()},'Consent saved.');}
  parameterList():string[]{return this.parameters().split('\n').map(item=>item.trim()).filter(Boolean);}
  scheduleIso():string|undefined{return this.scheduledAt()?new Date(this.scheduledAt()).toISOString():undefined;}
  templateBody(item:WhatsAppTemplate):string{return item.components?.find(part=>part.type==='BODY')?.text||'';}
  today():string{return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}
  money(value:number):string{return new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(value||0);}
  exportCsv():void{const headers=['Date','Client','Phone','Order','Category','Template','Content','Source','Status','Cost','Meta message ID','Failure'];const values=this.filteredMessages().map(item=>[item.scheduledAt,item.clientName,item.phone,item.orderId,item.category,item.templateName,item.content,item.source,item.status,item.estimatedCost,item.messageId||'',item.failureReason||'']);const csv=[headers,...values].map(row=>row.map(value=>`"${String(value??'').replaceAll('"','""')}"`).join(',')).join('\r\n');const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));link.download=`mannam-whatsapp-${this.today()}.csv`;link.click();URL.revokeObjectURL(link.href);}
}
