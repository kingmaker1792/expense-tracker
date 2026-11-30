import { AfterViewInit, Component, ElementRef, OnDestroy, effect, input, viewChild } from '@angular/core';
import * as echarts from 'echarts/core';
import { BarChart, LineChart, PieChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsOption } from 'echarts';
import type { EChartsType } from 'echarts/core';

echarts.use([BarChart, LineChart, PieChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

@Component({
  selector: 'app-analytics-chart',
  standalone: true,
  template: '<div #canvas class="analytics-canvas" role="img" [attr.aria-label]="label()"></div>',
  styles: [':host{display:block;min-width:0}.analytics-canvas{width:100%;height:270px}@media(max-width:700px){.analytics-canvas{height:230px}}']
})
export class AnalyticsChart implements AfterViewInit, OnDestroy {
  readonly options = input.required<EChartsOption>();
  readonly label = input.required<string>();
  private readonly canvas = viewChild.required<ElementRef<HTMLDivElement>>('canvas');
  private chart?: EChartsType;
  private observer?: ResizeObserver;

  constructor() { effect(() => { this.options(); this.chart?.setOption(this.renderedOptions(), { notMerge: true }); }); }
  ngAfterViewInit(): void {
    const element = this.canvas().nativeElement;
    this.chart = echarts.init(element, undefined, { renderer: 'canvas' });
    this.chart.setOption(this.renderedOptions());
    this.observer = new ResizeObserver(() => this.chart?.resize());
    this.observer.observe(element);
  }
  ngOnDestroy(): void { this.observer?.disconnect(); this.chart?.dispose(); }
  private renderedOptions(): EChartsOption {
    const options = this.options();
    return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? { ...options, animation: false }
      : options;
  }
}
