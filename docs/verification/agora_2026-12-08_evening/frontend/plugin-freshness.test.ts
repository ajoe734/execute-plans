import { afterEach, describe, expect, it, vi } from "vitest";
import { PLUGIN_CATALOG } from "@/agora/plugins/catalog";
import { PluginHost } from "@/agora/plugins/PluginRuntime";
import { PluginRevocationStore } from "@/agora/plugins/revocationPolling";

const entry = PLUGIN_CATALOG.plugins[0];
const key = `${entry.plugin_id}@${entry.plugin_version}`;
const made: Array<{host: PluginHost, release: () => void, unsub: () => void}> = [];
afterEach(() => { for (const r of made.splice(0)) { r.unsub(); r.release(); r.host.dispose(); } vi.useRealTimers(); });
function setup(fetchImpl: typeof fetch) {
 const store = new PluginRevocationStore({fetchImpl});
 const release = store.acquire();
 const host = new PluginHost({container:document.createElement("div"), pin:{plugin_id:entry.plugin_id,plugin_version:entry.plugin_version,artifact_digest:entry.artifact_digest,host_api_version:entry.host_api_version},widgetType:"candidate_funnel",registryVersion:"widget_registry.v2",getCatalog:store.getCatalog,data:{state:"ok",rows:[{stage:"shortlisted",count:3}]},size:{width:300,height:170},theme:"dark"});
 const unsub = store.subscribe(()=>host.recheck());
 made.push({host,release,unsub});
 return {store,host};
}
describe("v2.3 plugin status freshness requirements against actual bundled host",()=>{
 it("positive control: a received revocation blocks the mounted host",async()=>{
  const fetchImpl=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({revoked:[],disabled:[]}))).mockResolvedValue(new Response(JSON.stringify({revoked:[key],disabled:[]})));
  const {store,host}=setup(fetchImpl);
  expect((await host.mount()).status).toBe("ready");
  await store.tick();
  expect(host.getState()).toEqual({status:"blocked",reason:"revoked"});
 });
 it("does not mount before any authoritative status is known",async()=>{
  const {host}=setup(vi.fn().mockRejectedValue(new Error("offline")));
  expect((await host.mount()).status).not.toBe("ready");
 });
 it("stops the already mounted host after >120s status outage",async()=>{
  vi.useFakeTimers();
  const fetchImpl=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({revoked:[],disabled:[]}))).mockRejectedValue(new Error("offline"));
  const {host}=setup(fetchImpl);
  expect((await host.mount()).status).toBe("ready");
  await vi.advanceTimersByTimeAsync(121_000);
  host.recheck();
  host.update({state:"ok",rows:[{stage:"after-expiry",count:4}]});
  expect(host.getState().status).not.toBe("ready");
 });
});
