import { Injectable, inject } from '@angular/core';
import { getApp } from 'firebase/app';
import { collection, getDocs, getFirestore, query, orderBy, limit } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { FirebaseDataService } from './firebase-data.service';

export const WHATSAPP_INTERNAL_TEST_NUMBER = '9903513996';

export interface WhatsAppTemplate { id: string; metaId?: string; name: string; language: string; category: string; status: string; components: Array<{type:string;text?:string}>; }
export interface WhatsAppMessage { id: string; clientId: string; clientName: string; phone: string; templateName: string; category: string; content: string; status: string; source: string; orderId: string; campaignId: string; scheduledAt: string; estimatedCost: number; mode: string; messageId?: string; failureReason?: string; sentDay?: string; sentMonth?: string; }
export interface WhatsAppIncoming { id: string; from: string; type: string; text: string; receivedAt: string; messageId: string; }
export interface WhatsAppSettings { enabled: boolean; mode: 'test'|'production'; deliveryEnabled: boolean; deliveryTemplateId?: string; dailyBudget: number; monthlyBudget: number; utilityRate: number; marketingRate: number; currency: string; callbackUrl: string; }

@Injectable({providedIn:'root'})
export class WhatsAppService {
  private readonly data = inject(FirebaseDataService);
  private functions() { if (!this.data.user()) throw new Error('Sign in first.'); return getFunctions(getApp(), 'asia-south1'); }
  async call<T>(name:string, payload:object = {}):Promise<T> { const result = await httpsCallable<object,T>(this.functions(),name)(payload); return result.data; }
  async list<T>(name:string, max=500):Promise<T[]> { if (!this.data.user()) return []; const snapshot=await getDocs(query(collection(getFirestore(getApp()),name),orderBy('createdAt','desc'),limit(max)));return snapshot.docs.map(doc=>({...doc.data(),id:doc.id}) as T); }
  async templates():Promise<WhatsAppTemplate[]> { const snapshot=await getDocs(collection(getFirestore(getApp()),'whatsappTemplates'));return snapshot.docs.map(doc=>{const data=doc.data();return {...data,metaId:String(data['id']||''),id:doc.id} as WhatsAppTemplate;}); }
  async campaigns():Promise<Array<{id:string;name:string;status:string;queued:number;skipped:number;festival:string}>> {return this.list('whatsappCampaigns');}
  async incoming():Promise<WhatsAppIncoming[]> {const snapshot=await getDocs(query(collection(getFirestore(getApp()),'whatsappIncoming'),orderBy('receivedAt','desc'),limit(100)));return snapshot.docs.map(doc=>({id:doc.id,...doc.data()}) as WhatsAppIncoming);}
}
