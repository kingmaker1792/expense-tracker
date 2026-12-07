import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink, RouterLinkActive } from '@angular/router';
import { FirebaseDataService } from '../../firebase-data.service';
import { WhatsAppIncoming, WhatsAppMessage, WhatsAppService, WhatsAppSettings, WhatsAppTemplate, WHATSAPP_INTERNAL_TEST_NUMBER } from '../../whatsapp.service';

const NAV = [
  ['dashboard','Dashboard'],['send','Send message'],['bulk','Bulk messaging'],['festival','Festival wishes'],['templates','Message templates'],
  ['automated','Automated messages'],['scheduled','Scheduled messages'],['records','WhatsApp records'],['expenses','Expense report'],['settings','API settings']
] as const;
const FESTIVALS=['Diwali','Holi','Durga Puja','Dussehra','Eid','Christmas','New Year','Bengali New Year','Independence Day','Republic Day','Custom'];
@Component({selector:'app-whatsapp',imports:[FormsModule,RouterLink,RouterLinkActive],templateUrl:'./whatsapp.html',styleUrl:'./whatsapp.scss'})
export class WhatsApp implements OnInit {
  readonly data=inject(FirebaseDataService); readonly api=inject(WhatsAppService); readonly route=inject(ActivatedRoute);
  readonly internalTestNumber=WHATSAPP_INTERNAL_TEST_NUMBER;
  readonly nav=NAV; readonly festivals=FESTIVALS; readonly tab=signal('dashboard'); readonly busy=signal(false); readonly connecting=signal(false); readonly sendingTest=signal(false); readonly notice=signal('');
  readonly settings=signal<WhatsAppSettings>({enabled:false,mode:'test',deliveryEnabled:false,dailyBudget:0,monthlyBudget:0,utilityRate:0,marketingRate:0,currency:'INR',callbackUrl:'https://whatsappwebhook-sat6c3baaq-el.a.run.app'});
  readonly templates=signal<WhatsAppTemplate[]>([]); readonly messages=signal<WhatsAppMessage[]>([]); readonly campaigns=signal<Array<{id:string;name:string;status:string;queued:number;skipped:number;festival:string}>>([]);
  readonly incoming=signal<WhatsAppIncoming[]>([]);
  readonly senderReady=signal(false); readonly senderNameStatus=signal('');
  readonly selectedClient=signal(''); readonly selectedTemplate=signal(''); readonly parameters=signal(''); readonly scheduledAt=signal(''); readonly selectedIds=signal<string[]>([]); readonly clientSearch=signal('');
  readonly mediaUrl=signal('');
  readonly campaignName=signal(''); readonly campaignConfirmOpen=signal(false); readonly festival=signal('Diwali'); readonly dateFrom=signal(''); readonly dateTo=signal(''); readonly statusFilter=signal(''); readonly recordSearch=signal('');
  readonly consentClient=signal(''); readonly consentPhone=signal(''); readonly consentOptedIn=signal(false); readonly consentDelivery=signal(false); readonly consentMarketing=signal(false); readonly consentOptedOut=signal(false);
  readonly isAdmin=computed(()=>this.data.user()?.email?.toLowerCase()==='manmohan531993@gmail.com');
  readonly canTest=computed(()=>['manmohan531993@gmail.com','sonamagarwal463@gmail.com'].includes(this.data.user()?.email?.toLowerCase()||''));
  readonly allEligibleClients=computed(()=>{const category=this.templates().find(item=>item.id===this.selectedTemplate())?.category;const profiles=new Map(this.data.clientProfiles().map(profile=>[profile.id,profile]));return this.data.clients().filter(client=>{const profile=client.profileId?profiles.get(client.profileId):undefined;const consent=profile?.whatsappConsent;let digits=String(profile?.whatsappPhone||profile?.phone||'').replace(/\D/g,'');if(digits.length===10)digits=`91${digits}`;if(digits.length===11&&digits.startsWith('0'))digits=`91${digits.slice(1)}`;return !!profile&&!profile.hidden&&/^\d{11,15}$/.test(digits)&&!!consent?.optedIn&&!consent.optedOut&&!!consent.date&&!!consent.source&&(category==='MARKETING'?!!consent.marketing:category==='UTILITY'?!!consent.delivery:true);});});
  readonly eligibleClients=computed(()=>{const q=this.clientSearch().toLowerCase().trim();return this.allEligibleClients().filter(client=>!q||`${client.name} ${client.phone}`.toLowerCase().includes(q));});
  readonly selectedEligibleIds=computed(()=>{const eligible=new Set(this.allEligibleClients().map(client=>client.profileId));return this.selectedIds().filter(id=>eligible.has(id));});
  readonly campaignEstimatedCost=computed(()=>{const category=this.templates().find(item=>item.id===this.selectedTemplate())?.category;return this.selectedEligibleIds().length*(category==='MARKETING'?this.settings().marketingRate:this.settings().utilityRate);});
  readonly approvedTemplates=computed(()=>this.templates().filter(item=>item.status==='APPROVED'));
  readonly deliveryTemplateName=computed(()=>this.templates().find(item=>item.id===this.settings().deliveryTemplateId)?.name||'None selected');
  canUseDeliveryTemplate(item:WhatsAppTemplate):boolean{
    if(item.status!=='APPROVED'||item.category!=='UTILITY')return false;
    const components=item.components||[];const body=components.find(part=>part.type==='BODY')?.text||'';
    const indexes=[...body.matchAll(/\{\{(\d+)\}\}/g)].map(match=>Number(match[1]));
    return indexes.includes(1)&&indexes.includes(2)&&indexes.every(index=>[1,2,3].includes(index))&&
      !components.some(part=>part.type!=='BODY'&&/\{\{/.test(JSON.stringify(part)));
  }
  readonly filteredMessages=computed(()=>this.messages().filter(item=>{
    const q=this.recordSearch().toLowerCase().trim();return (!this.statusFilter()||item.status===this.statusFilter())&&(!this.dateFrom()||item.scheduledAt.slice(0,10)>=this.dateFrom())&&(!this.dateTo()||item.scheduledAt.slice(0,10)<=this.dateTo())&&(!q||`${item.clientName} ${item.phone} ${item.templateName} ${item.orderId} ${item.content}`.toLowerCase().includes(q));
  }));
  readonly stats=computed(()=>{const all=this.filteredMessages();return {total:all.length,today:all.filter(item=>item.sentDay===this.today()).length,delivered:all.filter(item=>item.status==='Delivered').length,read:all.filter(item=>item.status==='Read').length,failed:all.filter(item=>item.status==='Failed').length,pending:all.filter(item=>item.status==='Pending'||item.status==='Processing').length,scheduled:all.filter(item=>item.status==='Scheduled').length,cost:all.filter(item=>!!item.sentDay).reduce((sum,item)=>sum+Number(item.estimatedCost||0),0)};});
  readonly canSend=computed(()=>this.settings().enabled&&this.senderReady()&&!!this.selectedTemplate());
  constructor(){this.route.paramMap.subscribe(params=>this.tab.set(params.get('section')||'dashboard'));this.route.queryParamMap.subscribe(params=>this.recordSearch.set(params.get('q')||''));}
  async ngOnInit():Promise<void>{await this.refresh();if(this.canTest()){try{const result=await this.api.call<{updated?:number}>('whatsappBackfillDeliveryConsent');if(result.updated){this.show(`Delivery consent recorded for ${result.updated} existing client profiles.`);}}catch(error){this.show(error,true);}}}
  async refresh():Promise<void>{this.busy.set(true);try{const [settings,templates,messages,campaigns,incoming,sender]=await Promise.all([this.api.call<WhatsAppSettings>('whatsappGetSettings'),this.api.templates(),this.api.list<WhatsAppMessage>('whatsappMessages'),this.api.campaigns(),this.api.incoming(),this.api.call<{sendReady:boolean;nameStatus:string}>('whatsappSenderStatus').catch(()=>({sendReady:false,nameStatus:'Unavailable'}))]);this.settings.set(settings);this.templates.set(templates);this.messages.set(messages);this.campaigns.set(campaigns);this.incoming.set(incoming);this.senderReady.set(sender.sendReady);this.senderNameStatus.set(sender.nameStatus);}catch(error){this.show(error,true);}finally{this.busy.set(false);}}
  async action<T>(name:string,payload:object,success:string):Promise<T|undefined>{this.busy.set(true);try{const result=await this.api.call<T>(name,payload);this.show(success);await this.refresh();return result;}catch(error){this.show(error,true);return undefined;}finally{this.busy.set(false);}}
  show(value:unknown,error=false):void{const message=typeof value==='string'?value:String((value as {message?:string})?.message||value);this.notice.set(`${error?'error':'ok'}:${message}`);setTimeout(()=>this.notice.set(''),6000);}
  async saveSettings():Promise<void>{await this.action('whatsappSaveSettings',this.settings(),'Settings saved.');}
  async testConnection():Promise<void>{if(this.connecting())return;this.connecting.set(true);try{const result=await this.api.call<{number:string;verifiedName:string;nameStatus:string;sendReady:boolean}>('whatsappTestConnection');this.senderReady.set(result.sendReady);this.senderNameStatus.set(result.nameStatus);this.show(result.sendReady?`Ready to send: ${result.verifiedName} · ${result.number}`:`Connected, but cannot send: Meta display name status is ${result.nameStatus}.`,!result.sendReady);}catch(error){this.show(error,true);}finally{this.connecting.set(false);}}
  async sendTest():Promise<void>{if(this.sendingTest())return;this.sendingTest.set(true);try{await this.api.call('whatsappSendTest');await this.refresh();this.show(`Meta accepted the approved delivery-template test to ${this.internalTestNumber}. Check its delivery in WhatsApp records.`);}catch(error){this.show(error,true);}finally{this.sendingTest.set(false);}}
  async syncTemplates():Promise<void>{const result=await this.action<{count:number}>('whatsappSyncTemplates',{},'Templates synchronized from Meta.');if(result)this.show(`${result.count} Meta template${result.count===1?'':'s'} synchronized. Check each template's approval status below.`);}
  async send():Promise<void>{if(!this.selectedClient()||!this.selectedTemplate()){this.show('Select a client and approved template.',true);return;}await this.action('whatsappQueueMessage',{clientId:this.selectedClient(),templateId:this.selectedTemplate(),parameters:this.parameterList(),mediaUrl:this.mediaUrl(),scheduledAt:this.scheduleIso()},'Message queued.');}
  queueCampaign():void{if(!this.campaignName().trim()||!this.selectedEligibleIds().length||!this.selectedTemplate()){this.show('Enter a campaign name, approved template and eligible recipients.',true);return;}if(this.selectedEligibleIds().length>500){this.show('Select up to 500 clients per campaign.',true);return;}this.campaignConfirmOpen.set(true);}
  async confirmQueueCampaign():Promise<void>{const ids=this.selectedEligibleIds();if(!ids.length||ids.length>500){this.campaignConfirmOpen.set(false);this.show('Review eligible recipients and try again.',true);return;}this.campaignConfirmOpen.set(false);const result=await this.action<{queued:number;skipped:unknown[]}>('whatsappQueueCampaign',{name:this.campaignName().trim(),festival:this.tab()==='festival'?this.festival():'',clientIds:ids,templateId:this.selectedTemplate(),parameters:this.parameterList(),mediaUrl:this.mediaUrl(),scheduledAt:this.scheduleIso()},'Campaign created.');if(result){this.selectedIds.set([]);this.campaignName.set('');this.show(`${result.queued} queued · ${result.skipped.length} skipped.`);}}
  async cancelCampaign(id:string):Promise<void>{if(!confirm('Cancel all unsent messages in this campaign?'))return;await this.action('whatsappCancelCampaign',{id},'Campaign cancelled.');}
  async retry(id:string):Promise<void>{await this.action('whatsappRetryMessage',{id},'Message queued for retry.');}
  async useDeliveryTemplate(id:string):Promise<void>{await this.action('whatsappSetDeliveryTemplate',{id},'Delivery template selected.');}
  chooseTemplate(id:string):void{this.selectedTemplate.set(id);this.selectedIds.set([]);}
  selectAll():void{this.selectedIds.set(this.eligibleClients().filter(client=>!!client.profileId).map(client=>client.profileId!));}
  selectAllEligible():void{this.selectedIds.set(this.allEligibleClients().filter(client=>!!client.profileId).map(client=>client.profileId!));}
  toggleClient(id:string):void{this.selectedIds.update(ids=>ids.includes(id)?ids.filter(item=>item!==id):[...ids,id]);}
  chooseConsentById(id:string):void{this.consentClient.set(id);const client=this.data.clients().find(item=>item.key===id);const profile=client?.profileId?this.data.clientProfiles().find(item=>item.id===client.profileId):undefined;const consent=profile?.whatsappConsent;this.consentPhone.set(profile?.whatsappPhone||client?.phone||'');this.consentOptedIn.set(!!consent?.optedIn);this.consentDelivery.set(!!consent?.delivery);this.consentMarketing.set(!!consent?.marketing);this.consentOptedOut.set(!!consent?.optedOut);}
  async saveConsent():Promise<void>{const client=this.data.clients().find(item=>item.key===this.consentClient());if(!client){this.show('Choose a client.',true);return;}await this.action('whatsappUpdateConsent',{clientId:client.profileId||'',client:{name:client.name,phone:client.phone,address:client.address,location:client.location,residentReferral:client.residentReferral},whatsappPhone:this.consentPhone(),optedIn:this.consentOptedIn(),delivery:this.consentDelivery(),marketing:this.consentMarketing(),optedOut:this.consentOptedOut()},'Consent saved.');}
  parameterList():string[]{return this.parameters().split('\n').map(item=>item.trim()).filter(Boolean);}
  scheduleIso():string|undefined{return this.scheduledAt()?new Date(this.scheduledAt()).toISOString():undefined;}
  templateBody(item:WhatsAppTemplate):string{return item.components?.find(part=>part.type==='BODY')?.text||'';}
  today():string{return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}
  money(value:number):string{return new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(value||0);}
  exportCsv():void{const headers=['Date','Client','Phone','Order','Category','Template','Content','Source','Status','Cost','Meta message ID','Failure'];const values=this.filteredMessages().map(item=>[item.scheduledAt,item.clientName,item.phone,item.orderId,item.category,item.templateName,item.content,item.source,item.status,item.estimatedCost,item.messageId||'',item.failureReason||'']);const csv=[headers,...values].map(row=>row.map(value=>`"${String(value??'').replaceAll('"','""')}"`).join(',')).join('\r\n');const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));link.download=`mannam-whatsapp-${this.today()}.csv`;link.click();URL.revokeObjectURL(link.href);}
}
