import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { readEtsModule } from './lib/ets-module-staging.mjs';
import { loadNativeSourceModules } from '../harmony-book-source-engine/scripts/lib/load-native-source-modules.mjs';
import { imageScriptTestRuntime } from './lib/image-script-test-runtime.mjs';

const mods = await loadNativeSourceModules();
try {
  const files = new Map();
  let decrypts = 0;
  const budget = { touched: 0, writes: 0 };
  const scriptRuntime = imageScriptTestRuntime();
  // 真实的参数校验 + 可控的重排结果：ImageKit 编解码在设备上验证，这里只验证管线如何调用它。
  const reorderCalls = [];
  let reorderOutput = null, reorderFailure = '', reorderGate = null;
  const transformSandbox = vm.createContext({ image: {}, Uint8Array, ArrayBuffer, console });
  vm.runInContext(stripTypeScriptTypes(readFileSync(new URL(
    '../harmony-book-source-engine/sourceengine/src/main/ets/core/nativesource/NativeImageTransform.ts', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, ''), { mode: 'strip' }), transformSandbox);
  const realTransform = vm.runInContext('NativeImageTransform', transformSandbox);
  const NativeImageTransform = {
    options: json => realTransform.options(json),
    async reorderStrips(input, json) {
      realTransform.options(json);
      reorderCalls.push({ input: Buffer.from(input), options: JSON.parse(json) });
      if (reorderGate) await reorderGate.wait();
      if (reorderFailure) throw new Error(reorderFailure);
      return reorderOutput || input;
    }
  };
  // 长图走单独的实现：这里只控制走哪条路，真实实现在文件末尾用假画布验证。
  const longReorder = { large: false, calls: 0 };
  const sandbox = vm.createContext({
    NativeImageTransform,
    LongImageReorder: {
      needed: async () => longReorder.large,
      async reorder(input) { longReorder.calls++; if (reorderGate) await reorderGate.wait(); return reorderOutput || input; }
    },
    console, Uint8Array, ArrayBuffer,
    util: { TextEncoder: class { encodeInto(text) { return new TextEncoder().encode(text); } },
      Base64Helper: class { decodeSync(text) {
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new Error('bad base64');
        return new Uint8Array(Buffer.from(text, 'base64'));
      } } },
    ReaderImageCache: {
      directory: () => '/files/reader_images',
      exists: path => !!files.get(path)?.length,
      async registerExisting() {},
      async commit(path, bytes) { files.set(path, Buffer.from(bytes)); }
    },
    NativeSourceSpec: mods.NativeSourceSpec,
    NativeImageScriptRunner: scriptRuntime.runner,
    PluginContentSourceBridge: {
      hasImageDecoder: () => false,
      decodeImage: async () => null
    },
    digestHashHex: (algorithm, text) => crypto.createHash(algorithm).update(text).digest('hex'),
    HttpClient: { CANCELLED_ERROR: '书源请求已取消' },
    AppStorage: { get: () => '/cache' },
    ReaderCacheBudget: { touchComicFile() { budget.touched++; }, noteComicWrite(path) {
      assert.ok(files.has(path), 'register only the completed image path'); budget.writes++;
    } },
    fs: { OpenMode: { CREATE: 1, WRITE_ONLY: 2, TRUNC: 4 }, mkdirSync() {},
      accessSync: path => files.has(path), openSync: path => ({ fd: path }), closeSync() {},
      writeSync: (fd, data) => files.set(fd, Buffer.from(data)) },
    NativeSourceCrypto: {
      decryptBytes() { throw new Error('Image pipeline must use asynchronous crypto'); },
      async decryptBytesAsync(algorithm, input, keyHex, ivHex) {
        decrypts++;
        const [family, mode, padding] = algorithm.toLowerCase().split('/');
        const key = Buffer.from(keyHex, 'hex');
        const cipherName = family === 'aes' ? `aes-${key.length * 8}-${mode}` : `des-ede3-${mode}`;
        const cipher = crypto.createDecipheriv(cipherName, key, mode === 'ecb' ? null : Buffer.from(ivHex, 'hex'));
        if (padding === 'nopadding') cipher.setAutoPadding(false);
        return new Uint8Array(Buffer.concat([cipher.update(input), cipher.final()]));
      }
    }
  });
  for (const file of ['core/nativesource/SourceImageDecoder.ts', 'core/book/ComicImagePipeline.ts',
    'core/book/ReaderImageMarker.ts']) {
    const code = stripTypeScriptTypes(readEtsModule(file).replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, ''), {mode:'strip'});
    vm.runInContext(code, sandbox);
  }
  const { pipeline, decoder, marker } = vm.runInContext(
    '({pipeline:ComicImagePipeline,decoder:SourceImageDecoder,marker:ReaderImageMarker})',sandbox);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000b49444154789c636000020000050001a5f645400000000049454e44ae426082','hex');
  const source = {bookSourceUrl:'https://example.com',contentRule:{imageDecode:''}};
  let downloads = 0;
  let response = png;
  const requests = [];
  const http = { async executeBinary(request,limit) {
    downloads++; requests.push({request,limit});
    return {success:true,statusCode:200,data:response};
  } };
  const raw = (name, decode, headers = {}) => `https://example.com/${name}.jpg,${JSON.stringify({decode,headers})}`;
  const encrypt = (plain,key,iv,mode='cbc') => {
    const cipher=crypto.createCipheriv(`aes-${key.length*8}-${mode}`,key,iv);
    return Buffer.concat([cipher.update(plain),cipher.final()]);
  };
  for(const length of [16,24,32]) {
    const key=crypto.randomBytes(length);
    for(let index=0;index<3;index++) {
      const iv=crypto.randomBytes(16);
      if(index===0) iv.write('BM'); // A random IV is not necessarily a BMP header.
      response=Buffer.concat([iv,encrypt(png,key,iv)]);
      const decode={algorithm:'AES/CBC/PKCS7Padding',key:key.toString('hex'),iv:'',ivPrefixBytes:16};
      const url=raw(`prefix-${length}-${index}`,decode,{'Accept-Language':'zh-CN'});
      const output=await pipeline.materialize(http,source,url,true);
      assert.deepEqual(files.get(output),png);
      assert.equal(requests.at(-1).request.headers['Accept-Language'],'zh-CN');
      assert.equal(requests.at(-1).limit,20*1024*1024);
      const before=downloads;
      assert.equal(await pipeline.materialize(http,source,url,true),output);
      assert.equal(downloads,before,'cache avoids another download/decrypt');
    }
  }
  const key=crypto.randomBytes(32),iv=crypto.randomBytes(16);
  const fixed={algorithm:'AES/CBC/PKCS5Padding',key:key.toString('hex'),iv:iv.toString('hex')};
  response=encrypt(png,key,iv);
  assert.deepEqual(files.get(await pipeline.materialize(http,source,raw('fixed',fixed))),png);
  response=encrypt(png,key,iv,'ctr');
  assert.deepEqual(files.get(await pipeline.materialize(http,source,raw('ctr',{...fixed,algorithm:'AES/CTR/NoPadding'}))),png);
  const tripleKey=crypto.randomBytes(24),tripleIv=crypto.randomBytes(8);
  const tripleCipher=crypto.createCipheriv('des-ede3-cbc',tripleKey,tripleIv);
  response=Buffer.concat([tripleCipher.update(png),tripleCipher.final()]);
  assert.deepEqual(files.get(await pipeline.materialize(http,source,raw('3des',{algorithm:'3DES/CBC/PKCS5Padding',key:tripleKey.toString('hex'),iv:tripleIv.toString('hex')}))),png);

  const prefix={...fixed,iv:'',ivPrefixBytes:16};
  for(const [name,bytes,ext] of [['png',png,'.png'], ['heic',Buffer.concat([Buffer.from([0,0,0,24]),Buffer.from('ftypheic'),Buffer.alloc(20)]),'.heic']]) {
    const before=decrypts; response=bytes;
    const result=await pipeline.materialize(http,source,raw(`plain-${name}`,prefix));
    assert.equal(decrypts,before,'ordinary images must bypass decryption');
    assert(result.endsWith(ext)); assert.deepEqual(files.get(result),bytes);
  }
  // A non-zero byteOffset must never leak adjacent bytes into the image file.
  const padded=Buffer.concat([Buffer.from('junk'),png,Buffer.from('trailing')]);
  response=padded.subarray(4,4+png.length);
  assert.deepEqual(files.get(await pipeline.materialize(http,source,raw('view',prefix))),png);
  for(const [name,bytes] of [['truncated',Buffer.alloc(17)],['not-image',Buffer.concat([iv,encrypt(Buffer.from('not an image'),key,iv)])]]) {
    response=bytes;
    await assert.rejects(pipeline.materialize(http,source,raw(name,prefix)),/正文图片解密失败/);
  }
  for(const decode of [{...prefix,ivPrefixBytes:8},{...prefix,iv:fixed.iv},{...prefix,algorithm:'3DES/CBC/PKCS5Padding'}]) {
    await assert.rejects(pipeline.materialize(http,source,raw('invalid',decode)),/解密配置无效/);
  }
  await assert.rejects(pipeline.materialize({executeBinary:async()=>({success:false,statusCode:403,data:new Uint8Array()})},source,raw('403',prefix)),/HTTP 403/);
  response=Buffer.concat([iv,encrypt(png,key,iv)]);
  await assert.rejects(pipeline.materialize(http,source,raw('wrong-key',{...prefix,key:'00'.repeat(32)})),/正文图片解密失败/);
  response=png;
  const original=await pipeline.materialize(http,source,raw('identity',prefix,{Referer:'https://a.example'}));
  const changed=await pipeline.materialize(http,source,raw('identity',fixed,{Referer:'https://a.example'}));
  const headersChanged=await pipeline.materialize(http,source,raw('identity',prefix,{Referer:'https://b.example'}));
  assert.notEqual(original,changed); assert.notEqual(original,headersChanged);
  const tokenOne=await pipeline.materialize(http,source,raw('protected',prefix,{'X-Media-Token':'one',Host:'evil',Connection:'close','X-Bad':'a\r\nb'}));
  assert.equal(requests.at(-1).request.headers['X-Media-Token'],'one');
  assert.equal(requests.at(-1).request.headers.Host,undefined);
  assert.equal(requests.at(-1).request.headers.Connection,undefined);
  assert.equal(requests.at(-1).request.headers['X-Bad'],undefined);
  assert.deepEqual([...requests.at(-1).request.protectedHeaderNames],['X-Media-Token']);
  const tokenTwo=await pipeline.materialize(http,source,raw('protected',prefix,{'X-Media-Token':'two'}));
  assert.notEqual(tokenOne,tokenTwo,'media credentials participate in cache identity');
  await assert.rejects(pipeline.materialize({executeBinary:async()=>({success:false,statusCode:0,data:new Uint8Array(),error:'API 22 required'})},
    source,raw('unsupported',null,{'X-Media-Token':'one'})),/API 22/);
  await assert.rejects(decoder.decodeAsync(new Uint8Array(20*1024*1024+1),{...prefix,keyEncoding:'hex'},20*1024*1024),/byte limit/);
  // data: images become cache files without a download, and imageDecode applies to them as well.
  const beforeData=downloads;
  const dataUrl=`data:image/png;base64,${png.toString('base64')}`;
  const dataPath=await pipeline.materialize(http,source,dataUrl,true);
  assert(dataPath.startsWith('/files/reader_images/') && dataPath.endsWith('.png'),dataPath);
  assert.deepEqual(files.get(dataPath),png);
  assert.equal(await pipeline.materialize(http,source,dataUrl,true),dataPath,'data: cache hit');
  const urlSafe=`data:image/png;base64,${png.toString('base64url')}`;
  assert.deepEqual(files.get(await pipeline.materialize(http,source,urlSafe,true)),png);
  const encryptedData=`data:image/jpeg;base64,${encrypt(png,key,iv).toString('base64')},${JSON.stringify({decode:fixed})}`;
  assert.deepEqual(files.get(await pipeline.materialize(http,source,encryptedData,true)),png);
  assert.equal(downloads,beforeData,'data: images never hit the network');
  await assert.rejects(pipeline.materialize(http,source,'data:image/png;base64,',true),/没有数据/);
  await assert.rejects(pipeline.materialize(http,source,'data:image/png;base64,@@@@',true),/Base64/);
  const svg=`data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`;
  assert.equal(await pipeline.materialize(http,source,svg,true),svg,'unrecognised embedded formats stay inline');
  // A failed image becomes a marker that carries its reason; such chapters are detected before caching.
  const failed=marker.create(marker.failureSource('正文图片解密失败：密钥为空 [x]'));
  assert.equal(marker.failureReason(marker.parse(failed).source),'正文图片解密失败：密钥为空 [x]');
  assert.ok(marker.hasFailure(`前文

${failed}

后文`));
  assert.ok(!marker.hasFailure(marker.create(dataPath)));
  assert.equal(marker.failureReason(dataPath),'');
  const definition = {nativeSource:1,name:'script',url:source.bookSourceUrl,type:'comic',
    search:{url:'/search',list:'$.items[*]',fields:{name:'$.name',bookUrl:'$.url'}},
    js:'function decodeImage(bytes,ctx){return bytes.subarray(ctx.params.offset)}',
    content:{images:'= data.images',imageDecode:{script:'decodeImage',params:{offset:4}}}};
  const scripted = {...source,jsLib:mods.NativeSourceSpec.pack(definition)};
  const decodeScript = {script:'decodeImage',params:{offset:4},processPlainImages:false};
  const scriptUrl = raw('script',decodeScript);
  response=Buffer.concat([Buffer.from('junk'),png]);
  const first = await pipeline.materialize(http,scripted,scriptUrl,true);
  assert.deepEqual(files.get(first),png);
  const count=downloads;
  assert.equal(await pipeline.materialize(http,scripted,scriptUrl,true),first);
  assert.equal(downloads,count);
  definition.js+='\n// new version'; scripted.jsLib=mods.NativeSourceSpec.pack(definition);
  const updated=await pipeline.materialize(http,scripted,scriptUrl,true);
  assert.notEqual(updated,first);
  const indexed=await pipeline.materialize(http,scripted,scriptUrl,true,()=>false,1);
  assert.notEqual(indexed,updated);
  const changedHeaders=await pipeline.materialize(http,scripted,raw('script',decodeScript,{Referer:'https://new.example'}),true);
  assert.notEqual(changedHeaders,updated);
  response=Buffer.concat([Buffer.from('junk!'),png]);
  const changedParams=await pipeline.materialize(http,scripted,raw('script',{...decodeScript,params:{offset:5}}),true);
  assert.notEqual(changedParams,updated); assert.deepEqual(files.get(changedParams),png);
  response=png;
  const beforeScripts=scriptRuntime.stats.created;
  await pipeline.materialize(http,scripted,raw('plain-script',decodeScript),true);
  assert.equal(scriptRuntime.stats.created,beforeScripts);
  definition.content.imageDecode.processPlainImages=true;
  definition.js='function decodeImage(bytes,ctx){return bytes}'; scripted.jsLib=mods.NativeSourceSpec.pack(definition);
  await pipeline.materialize(http,scripted,raw('plain-process',{...decodeScript,processPlainImages:true}),true);
  assert.equal(scriptRuntime.stats.created,beforeScripts+1);
  await assert.rejects(pipeline.materialize(http,scripted,scriptUrl,true),/已变更/);
  await assert.rejects(pipeline.materialize(http,source,scriptUrl,true),/当前书源定义/);
  await assert.rejects(pipeline.materialize(http,scripted,raw('bad-script',{script:5}),true),/函数名/);
  await assert.rejects(pipeline.materialize(http,scripted,raw('bad-params',{script:'decodeImage',params:[]}),true),/params/);
  await assert.rejects(pipeline.materialize(http,scripted,raw('mixed',{...decodeScript,algorithm:'AES/CBC/PKCS7Padding'}),true),/混用/);
  definition.js='function decodeImage(bytes,ctx){return new Uint8Array([1,2,3])}'; scripted.jsLib=mods.NativeSourceSpec.pack(definition);
  await assert.rejects(pipeline.materialize(http,scripted,raw('bad-output',{...decodeScript,processPlainImages:true}),true),/不是支持的图片/);
  let stop=false;
  const cancelHttp={executeBinary:async()=>{stop=true;return {success:true,statusCode:200,data:response}}};
  const fileCount=files.size;
  await assert.rejects(pipeline.materialize(cancelHttp,scripted,raw('cancel',decodeScript),true,()=>true),/已取消/);
  definition.content.imageDecode.processPlainImages=false; scripted.jsLib=mods.NativeSourceSpec.pack(definition);
  await assert.rejects(pipeline.materialize(cancelHttp,scripted,raw('cancel',decodeScript),true,()=>stop),/已取消/);
  assert.equal(files.size,fileCount);

  // 条带重排：合法图片按 reorder 还原后再缓存。
  response=png;
  const reorderUrl=(name,reorder,headers={})=>`https://example.com/${name}.webp,${JSON.stringify({headers,reorder})}`;
  // 没有 reorder（或 count 为 1）的图片缓存键与改动前一致，已有缓存继续命中。
  const legacyKey=crypto.createHash('sha256').update(`${source.bookSourceUrl}\nhttps://example.com/r-plain.webp\n\n\n\n\n0\n{}`).digest('hex');
  const plainPath=await pipeline.materialize(http,source,'https://example.com/r-plain.webp,{"headers":{}}',true);
  assert.equal(plainPath,`/files/reader_images/${legacyKey}.png`);
  let calls=reorderCalls.length;
  assert.equal(await pipeline.materialize(http,source,reorderUrl('r-plain',{count:1}),true),plainPath,'count 1 is a no-op');
  assert.equal(reorderCalls.length,calls);
  const restored=Buffer.concat([png,Buffer.from('restored')]);
  reorderOutput=restored;
  const tenPath=await pipeline.materialize(http,source,reorderUrl('r-ten',{count:10},{Referer:'https://jm.example/'}),true);
  assert.deepEqual(files.get(tenPath),restored);
  assert.equal(requests.at(-1).request.headers.Referer,'https://jm.example/');
  assert.deepEqual(reorderCalls.at(-1).options,{count:10,order:[9,8,7,6,5,4,3,2,1,0],remainder:'last',format:'image/png',quality:95});
  assert.deepEqual(reorderCalls.at(-1).input,png);
  calls=reorderCalls.length; let before=downloads;
  assert.equal(await pipeline.materialize(http,source,reorderUrl('r-ten',{count:10},{Referer:'https://jm.example/'}),true),tenPath);
  assert.equal(reorderCalls.length,calls,'cache hit skips reorder'); assert.equal(downloads,before);
  // 等价写法规范化后命中同一缓存；参数变化不命中旧缓存。
  assert.equal(await pipeline.materialize(http,source,reorderUrl('r-ten',{quality:95,remainder:'last',count:10},{Referer:'https://jm.example/'}),true),tenPath);
  for(const changed of [{count:8},{count:10,remainder:'first'},{count:10,format:'image/webp'},{count:10,quality:90},
    {count:10,order:[0,1,2,3,4,5,6,7,8,9]}]) {
    assert.notEqual(await pipeline.materialize(http,source,reorderUrl('r-ten',changed,{Referer:'https://jm.example/'}),true),tenPath);
  }
  assert.deepEqual(reorderCalls.at(-1).options.order,[0,1,2,3,4,5,6,7,8,9]);
  // data: 内嵌图片同样适用。
  assert.deepEqual(files.get(await pipeline.materialize(http,source,`data:image/png;base64,${png.toString('base64')},${JSON.stringify({reorder:{count:2}})}`,true)),restored);
  // 参数无效、下载失败、内容不是图片、重排失败都让这一张图失败，绝不回退成原地址（那样会显示乱序原图）。
  for(const bad of [{count:0},{count:257},{count:2.5},{count:2,order:[0,0]},{count:2,order:[0]},{count:2,remainder:'middle'},
    {count:2,format:'image/gif'},{count:2,quality:101}]) {
    await assert.rejects(pipeline.materialize(http,source,reorderUrl('r-bad',bad),true),/条带重排参数无效/);
  }
  for(const bad of ['10',[10],5]) await assert.rejects(pipeline.materialize(http,source,reorderUrl('r-bad',bad),true),/必须是对象/);
  await assert.rejects(pipeline.materialize({executeBinary:async()=>({success:false,statusCode:404,data:new Uint8Array()})},
    source,reorderUrl('r-404',{count:2}),true),/HTTP 404/);
  response=Buffer.from('not an image at all');
  await assert.rejects(pipeline.materialize(http,source,reorderUrl('r-text',{count:2}),true),/条带重排失败：图片不是支持的格式/);
  response=png; reorderFailure='reorderStrips 图片超过 4 Mi 像素或尺寸限制';
  await assert.rejects(pipeline.materialize(http,source,reorderUrl('r-large',{count:2}),true),/条带重排失败：reorderStrips 图片超过 4 Mi/);
  reorderFailure=''; reorderOutput=Buffer.from('garbage');
  await assert.rejects(pipeline.materialize(http,source,reorderUrl('r-garbage',{count:2}),true),/重排结果不是支持的图片格式/);
  reorderOutput=restored;
  // 同时最多两张在重排；排队中被取消的那张让出名额，不影响后面的。
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  let openGate; const gate=new Promise(resolve=>{openGate=resolve;});
  reorderGate={wait:()=>gate};
  calls=reorderCalls.length;
  let cancelQueued=false;
  const running=[pipeline.materialize(http,source,reorderUrl('r-c1',{count:2}),true),
    pipeline.materialize(http,source,reorderUrl('r-c2',{count:2}),true)];
  for(let i=0;i<20&&reorderCalls.length<calls+2;i++) await tick();
  const queuedCancel=pipeline.materialize(http,source,reorderUrl('r-c3',{count:2}),true,()=>cancelQueued);
  const queued=pipeline.materialize(http,source,reorderUrl('r-c4',{count:2}),true);
  for(let i=0;i<20;i++) await tick();
  assert.equal(reorderCalls.length,calls+2,'only two reorders run at once');
  cancelQueued=true; reorderGate=null; openGate();
  await Promise.all(running);
  await assert.rejects(queuedCancel,/已取消/);
  assert.deepEqual(files.get(await queued),restored);
  assert.equal(reorderCalls.length,calls+3);
  // 长图独占名额：它在排时普通图要等，排完各自都能继续。
  reorderGate={wait:()=>longGate}; let openLong; const longGate=new Promise(resolve=>{openLong=resolve;});
  longReorder.large=true;
  const longJob=pipeline.materialize(http,source,reorderUrl('r-long',{count:2}),true);
  for(let i=0;i<20&&longReorder.calls<1;i++) await tick();
  longReorder.large=false; calls=reorderCalls.length;
  const small=[pipeline.materialize(http,source,reorderUrl('r-s1',{count:2}),true),
    pipeline.materialize(http,source,reorderUrl('r-s2',{count:2}),true)];
  for(let i=0;i<20;i++) await tick();
  assert.equal(longReorder.calls,1); assert.equal(reorderCalls.length,calls,'nothing runs next to a long image');
  reorderGate=null; openLong();
  await Promise.all([longJob,...small]);
  assert.equal(reorderCalls.length,calls+2);

  // 真实的长图实现：假画布按条带读写，输出要与逐条带重排的结果一致。
  {
    const encoded=[]; let released=0, width=2, height=11, frames=1, pngBytes=100;
    const makeMap=(rows)=>({ rows,
      getImageInfoSync:()=>({alphaType:3}),
      async readPixels(area){ const {size,y}=area.region; const out=new Uint8Array(area.pixels);
        for(let r=0;r<size.height;r++) out.fill(this.rows[y+r],r*area.stride,(r+1)*area.stride); },
      async writePixels(area){ const {size,y}=area.region; const input=new Uint8Array(area.pixels);
        for(let r=0;r<size.height;r++) this.rows[y+r]=input[r*area.stride]; },
      async release(){ released++; } });
    let target=null;
    const longSandbox=vm.createContext({ console:{warn(){}}, Uint8Array, ArrayBuffer, NativeImageTransform: realTransform, image: {
      PixelMapFormat:{RGBA_8888:3},
      createImageSource:()=>({ async getImageInfo(){ return {size:{width,height}}; }, async getFrameCount(){ return frames; },
        async createPixelMap(){ return makeMap(Array.from({length:height},(_,i)=>i+1)); }, async release(){ released++; } }),
      createPixelMapSync(){ target=makeMap(new Array(height).fill(0)); return target; },
      createImagePacker:()=>({ async packToData(_map,options){ encoded.push(options.format);
        return new ArrayBuffer(options.format==='image/png'?pngBytes:10); }, async release(){ released++; } })
    } });
    vm.runInContext(stripTypeScriptTypes(readEtsModule('core/book/LongImageReorder.ts')
      .replace(/^import .*;\r?\n/gm,'').replace(/^export /gm,''),{mode:'strip'}),longSandbox);
    const long=vm.runInContext('LongImageReorder',longSandbox);
    const input=new Uint8Array([1,2,3]);
    assert.equal(await long.needed(input),false); assert.equal(released,1); released=0;
    await long.reorder(input,JSON.stringify({count:3,remainder:'last',format:'image/webp',quality:80}));
    assert.deepEqual(target.rows,[7,8,9,10,11,4,5,6,1,2,3],'last strip carries the remainder and comes first');
    assert.deepEqual(encoded,['image/webp']);
    assert.equal(released,4,'both canvases, the source and the packer are released');
    pngBytes=21*1024*1024;
    await long.reorder(input,JSON.stringify({count:2}));
    assert.deepEqual(encoded.slice(1),['image/png','image/jpeg'],'an oversized PNG falls back to JPEG');
    frames=2; await assert.rejects(long.reorder(input,JSON.stringify({count:2})),/动图/); frames=1;
    width=1200; height=16000;
    assert.equal(await long.needed(input),true);
    await assert.rejects(long.reorder(input,JSON.stringify({count:2})),/16 Mi/);
  }
  assert.ok(budget.writes > 0, 'new cache files must notify the comic cache budget');
  assert.ok(budget.touched > 0, 'cache hits must refresh the file usage time');
  console.log('comic-image-pipeline-check: per-image IVs, AES 128/192/256, fixed IV/CTR/3DES, plaintext/HEIF, data: images, cache identity, failure markers, strip reorder and failures passed');
} finally { mods.cleanup(); }
