"use strict";
require('./withDisposableCheckoutDb').verifyFixture();
const assert=require('node:assert/strict');
const {exportCatalogue,assertStableIdentity}=require('../src/services/cataloguePublication');
const {query,closePool}=require('../src/db/pool');
const {updateAdminProduct,createAdminProduct}=require('../src/services/adminService');
(async()=>{
 try {
  const a=await exportCatalogue();assert.equal(a.products.length,20);assert.equal(new Set(a.products.map(p=>p.slug)).size,20);
  for(const p of a.products){assert.ok(!['PAR-009','CAS-004'].includes(p.sku));assert.equal(p.effectivePrice,599);assert.ok(p.basePrice>=599);assert.equal(p.id,undefined);assert.ok(p.images.length);}
  assert.throws(()=>assertStableIdentity({sku:'WORK-002',slug:'classic-micro-french'},{slug:'different'}),{code:'PUBLISHED_IDENTITY_IMMUTABLE'});
  assert.throws(()=>assertStableIdentity({sku:'WORK-002',slug:'classic-micro-french'},{sku:'OTHER'}));
  const b=await exportCatalogue();assert.equal(a.revision,b.revision);
  // Invalid numeric variant data fails after the parent and image inserts.
  // No half-created product or image may leak into an export.
  await assert.rejects(()=>createAdminProduct({sku:'FIXTURE-ROLLBACK',name:'Rollback fixture',slug:'rollback-fixture',categoryId:a.products[0].categoryId,basePrice:1000,description:'Disposable fixture',images:['assets/fixture.webp'],variants:[{shape:'Almond',length:'Medium',priceAdjustment:Infinity}]},{roles:['fixture']}),{code:'22003'});
  assert.equal((await query("SELECT count(*)::int AS n FROM products WHERE sku='FIXTURE-ROLLBACK'")).rows[0].n,0);
  const row=(await query("SELECT id FROM products WHERE sku='WORK-002'")).rows[0];
  await updateAdminProduct(row.id,{name:'Synthetic name update'},{roles:['fixture']});
  const c=await exportCatalogue();const changed=c.products.find(p=>p.sku==='WORK-002');assert.equal(changed.slug,'classic-micro-french');assert.notEqual(a.revision,c.revision);
  await query("UPDATE products SET is_available=FALSE WHERE sku='WORK-002'");
  assert.equal((await exportCatalogue()).products.find(p=>p.sku==='WORK-002').isAvailable,false);
  await query("UPDATE products SET is_archived=TRUE WHERE sku='WORK-002'");
  assert.equal((await exportCatalogue()).products.some(p=>p.sku==='WORK-002'),false);
  await assert.rejects(()=>updateAdminProduct(row.id,{slug:'recycled-slug'},{roles:['fixture']}),{code:'PUBLISHED_IDENTITY_IMMUTABLE'});
  const active=(await query("SELECT id FROM products WHERE is_archived=FALSE AND sku='WORK-003'")).rows[0];
  await query("INSERT INTO product_variants(product_id,shape,length,sizing_mode,price_adjustment,is_available) VALUES($1,'Oval','Short','Standard','NaN',TRUE) ON CONFLICT DO NOTHING",[active.id]);
  await query("UPDATE product_variants SET price_adjustment='NaN' WHERE product_id=$1",[active.id]);
  await assert.rejects(()=>exportCatalogue(),/Invalid public variant/);
  console.log('PASS atomic public export, 20 real fixture SKUs, prices, public allowlist, stable slug, updates, unavailability, retirement');
 } finally {await closePool();}
})().catch(e=>{console.error(e);process.exitCode=1});
