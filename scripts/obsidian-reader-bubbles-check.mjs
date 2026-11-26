import assert from 'node:assert/strict';
import vm from 'node:vm';
import { loadObsidianReader } from './lib/obsidian-reader-fixture.mjs';
const {ThemeRuntime:runtime,ThemeAssetRegistry:assets,ReaderHarness,ReaderRegexFontRule:Rule,
  ReaderCommentBubblePainter:painter,store,sandbox,Canvas}=loadObsidianReader();
const reader=new ReaderHarness();

vm.runInContext(`{
  const parts = new ThemePackageParts();
  parts.light = { reader: { backgroundColor: '#F5EFE3', textColor: '#302C26' },
    regexEmphasis: { emphasisMode: 'bubble', emphasisColor: '#292620', emphasisTextColor: '#F2DEAE' },
    commentBubble: Object.assign(new ThemePackageCommentBubble(), { shape: 'rounded', radius: 0.12, fill: '#292620',
      stroke: '#C5A36A', text: '#F2DEAE', ornament: 'folio', ornamentColor: '#C5A36A' }) };
  parts.dark = { reader: { backgroundColor: '#1C1C1B', textColor: '#DED6C8' },
    regexEmphasis: { emphasisMode: 'bubble', emphasisColor: '#463B2A', emphasisTextColor: '#F4E3BF' },
    commentBubble: Object.assign(new ThemePackageCommentBubble(), { shape: 'rounded', radius: 0.12, fill: '#DEC79A',
      stroke: '#AF925E', text: '#30291E', ornament: 'folio', ornamentColor: '#AF925E' }) };
  parts.bubble = new ThemePackageBubble();
  parts.bubble.cap = 'assets/cap.svg';
  const record = { packageId: 'folio-pack', name: '藏书包', author: '', version: '1.0', description: '',
    baseTheme: 'plain-default', credits: [], parts };
  ThemePackRegistry.register(ThemePackRegistry.build(record, BuiltinThemeRegistry.findById('plain-default'),
    p => 'file://' + p));
}`, sandbox);

runtime.applyTheme('pack:folio-pack');
for(const dark of [false,true]) {
  store.set('appDarkMode',dark);reader.appDarkMode=dark;
  assert.equal(runtime.regexBubbleStyle(),'pack:folio-pack');
  const native=reader.buildReaderV2RegexStyleTemplate({});
  assert.equal(native.decorationStyleId,'pack:folio-pack');
  assert.equal(native.decorationEnabled,true);
  assert.equal(native.backgroundEnabled,true);
  assert.ok(assets.regexBubbleCap(native.decorationStyleId));
  assert.ok(native.decorationSizePx>0);
  const comment=reader.readerCommentBubbleStyle();
  assert.equal(comment.ornament,'folio');
  assert.equal(comment.fill,dark?0xFFDEC79A:0xFF292620);
  assert.equal(comment.text,dark?0xFF30291E:0xFFF2DEAE);
  for(const label of ['1','128','999+','本章说']) {
    const canvas=new Canvas(),h=painter.heightFor(18),w=Math.max(h,label.length*18+18*.84);
    painter.paint(canvas,10,10,10+w,10+h,comment,true);
    assert.equal(canvas.commands.length,4,'Body, foil edge, ribbon and fold must all be drawn');
    assert.ok(canvas.commands.every(c=>!c.d.includes('NaN')));
    assert.equal(canvas.commands[0].fill.red,(comment.fill>>>16)&255);
    assert.ok(canvas.commands[0].d.includes('Q'),'Bookplate has folded corners');
  }
  const key=dark?runtime.KEY_DARK_REGEX_BUBBLE_STYLE:runtime.KEY_LIGHT_REGEX_BUBBLE_STYLE;
  store.set(key,'invalid-legacy-value');assert.equal(runtime.regexBubbleStyle(),'pack:folio-pack');
  runtime.applyTheme('pack:folio-pack');
}
reader.sourceSettings={'段评填充颜色':'#123456','段评字体颜色':'#FFFFFF','段评样式':'自定义'};
const explicit=reader.readerCommentBubbleStyle();
assert.equal(explicit.fill,0xFF123456);assert.equal(explicit.text,0xFFFFFFFF);
assert.equal(explicit.stroke,0);assert.equal(explicit.radiusPx,4);
reader.rule=new Rule();reader.rule.emphasisMode='none';
assert.equal(reader.buildReaderV2RegexStyleTemplate({}).backgroundEnabled,false);
reader.rule=null;
runtime.applyTheme('plain-default');
assert.equal(runtime.regexBubbleStyle(),'capsule');
for (const dark of [false, true]) {
  reader.appDarkMode=dark;store.set('appDarkMode',dark);
  reader.sourceSettings={};
  const native=reader.readerCommentBubbleStyle();
  reader.sourceSettings={'段评填充颜色':'#123456','段评字体颜色':'#FFFFFF','段评样式':'3'};
  const compatible=reader.readerCommentBubbleStyle();
  assert.equal(compatible.identity(),native.identity(),'source defaults must not override the default outline');
  assert.equal(compatible.fill,0);
  assert.equal(compatible.radiusRatio,0.4);
  assert.equal(compatible.radiusPx,-1);
  assert.equal(compatible.text,compatible.stroke);
}
console.log('PASS: theme pack application → reader context → native text/cap style; both modes, comment/chapter painter, source overrides and default outline.');
