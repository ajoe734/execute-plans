import { describe, expect, it } from "vitest";
import { PLUGIN_CATALOG } from "@/agora/plugins/catalog";
import { loadWidgetRegistry, validateWidgetSpecV2_1AgainstRegistry, validateChartSpecGrammar } from "@/agora/widgets/registry";
import { validateTradingRoomWidgetSpec } from "@/agora/trading-room/workspaceValidation";

describe("one canonical plugin admission",()=>{
 it("Workspace path must reject the same Registry-disallowed plugin as the canonical WidgetSpec validator",()=>{
  const loaded=loadWidgetRegistry("widget_registry.v2");
  if (!loaded.ok) throw new Error("registry setup failed");
  const plugin={...PLUGIN_CATALOG.plugins[0],config:{}};
  const canonical={spec_version:"2.1",widget_type:"candidate_funnel",registry_version:loaded.version,registry_checksum:loaded.checksum,dependency_pins:{registry:{version:loaded.version,checksum:loaded.checksum}},render_mode:"plugin",plugin,query:{},data_source_id:"agora.candidate.members",sensitivity:"user_private"};
  const canonicalResult=validateWidgetSpecV2_1AgainstRegistry(canonical as never);
  expect(canonicalResult).toMatchObject({ok:false,code:"RENDERER_MISMATCH"});
  const legacy={id:"audit-plugin",widgetType:"candidate_funnel",dataSource:"agora.candidate.members",sensitivity:"user_private",chartSpec:{spec_version:"1.0",kind:"bar",encodings:{x:{field:"status",type:"nominal"},y:{field:"count",type:"quantitative"}}},interactions:[],render_mode:"plugin",plugin,registry_version:loaded.version};
  const legacyResult=validateTradingRoomWidgetSpec(legacy as never);
  expect(legacyResult.ok).toBe(canonicalResult.ok);
 });
 it("Workspace must resolve the pinned v2 registry when admitting the new factor_series entry",()=>{
  const loaded=loadWidgetRegistry("widget_registry.v2");
  if (!loaded.ok) throw new Error("registry setup failed");
  const chart={spec_version:"1.0",kind:"line",encodings:{x:{field:"timestamp",type:"temporal"},y:{field:"value",type:"quantitative"}}};
  expect(loaded.entriesByType.get("factor_series")?.status).toBe("active");
  expect(validateChartSpecGrammar(chart as never)).toBeNull();
  const widget={id:"audit-factor",widgetType:"factor_series",dataSource:"agora.factor.series",sensitivity:"user_private",chartSpec:chart,interactions:[],registry_version:loaded.version,registry_checksum:loaded.checksum};
  expect(validateTradingRoomWidgetSpec(widget as never)).toMatchObject({ok:true});
 });
 it("Workspace must admit the canonical Registry-approved Vega layer composition",()=>{
  const loaded=loadWidgetRegistry("widget_registry.v2");
  if (!loaded.ok) throw new Error("registry setup failed");
  const chart={spec_version:"2.0",chart:{node_type:"layer",node_id:"root",children:[
   {node_type:"leaf",node_id:"price",kind:"line",encodings:{x:{field:"trade_date",type:"temporal"},y:{field:"close",type:"quantitative"}}},
   {node_type:"leaf",node_id:"flow",kind:"area",encodings:{x:{field:"trade_date",type:"temporal"},y:{field:"cumulative_net_value",type:"quantitative"}}}
  ]}};
  const canonical={spec_version:"2.1",widget_type:"branch_flow_price_overlay",registry_version:loaded.version,registry_checksum:loaded.checksum,dependency_pins:{registry:{version:loaded.version,checksum:loaded.checksum}},render_mode:"chart_spec",renderer_adapter:"vega_lite",query:{},data_source_id:"winner_branch.branch_flow_daily",sensitivity:"user_private",chart_spec:chart};
  expect(validateWidgetSpecV2_1AgainstRegistry(canonical as never)).toMatchObject({ok:true});
  const widget={id:"audit-vega",widgetType:"branch_flow_price_overlay",dataSource:"winner_branch.branch_flow_daily",sensitivity:"user_private",chartSpec:chart,interactions:[],registry_version:loaded.version,registry_checksum:loaded.checksum,renderer_adapter:"vega_lite"};
  expect(validateTradingRoomWidgetSpec(widget as never)).toMatchObject({ok:true});
 });
});
