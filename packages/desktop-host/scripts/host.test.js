'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

test('remote host starts no local runtime and exposes no local preload or session IPC', async () => {
  const loaded = [];
  const windows = [];
  const app = new EventEmitter();
  app.setName = () => {};
  app.commandLine = { hasSwitch: () => true };
  app.getPath = () => '/tmp/not-created';
  app.requestSingleInstanceLock = () => true;
  app.quit = () => {};
  let boot;
  let iconsStarted = false;
  app.whenReady = () => ({ then: callback => { boot = callback; return { catch: () => {} }; } });
  class Window extends EventEmitter {
    constructor(options) {
      super(); this.options = options; windows.push(this);
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = callback => { this.popup = callback; };
    }
    async loadURL(url) { this.url = url; }
  }
  const electron = {
    app, BrowserWindow: Window, Menu: {buildFromTemplate: x => x, setApplicationMenu: () => {}},
    session: {defaultSession:{}}, dialog: {}, shell: {}, systemPreferences: {}, nativeTheme: {}, nativeImage: {},
    ipcMain: {handle: () => assert.fail('Remote host must never register local session IPC')},
  };
  const module = {exports: {}};
  const context = {module, __dirname:path.join(__dirname,'../lib'), process:{argv:['electron','main','--workspace-url=https://business.example'],env:{},platform:'linux'}, URL,
    require: id => {
      loaded.push(id);
      if (id === 'electron') return electron;
      if (id === './core-runtime' || id === './local-session') assert.fail('Remote imported local authority');
      if (id === './permissions') return {createPermissions: () => ({})};
      if (id === './theme-icons') return {createThemeIcons: () => ({start:()=>{ iconsStarted = true; },current:()=>null})};
      if (id === 'node:fs') return {mkdirSync:()=>{},chmodSync:()=>{}};
      return require(id.startsWith('./') ? path.join(__dirname,'../lib',id) : id);
    }};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../lib/host.js'),'utf8'),context);
  let onboarded = false;
  module.exports.runDesktop({mode:'remote',productName:'Test Business', beforeWorkspace:()=>assert.fail('Remote host must not initialize local preferences'), beforeBoot: async ({userData}) => {
    assert.equal(iconsStarted, true, 'System icon must follow the theme before onboarding');
    assert.equal(windows.length, 0);
    assert.equal(userData, '/tmp/not-created');
    onboarded = true;
  }});
  await boot();
  assert.equal(onboarded, true);
  assert.equal(windows.length,1);
  assert.equal(windows[0].url,'https://business.example');
  assert.equal(windows[0].options.webPreferences.preload,undefined);
  assert.equal(windows[0].options.webPreferences.sandbox,true);
  assert.equal(loaded.includes('./core-runtime'),false);
  const event = {preventDefault:()=>{event.blocked=true;}};
  windows[0].webContents.emit('will-attach-webview',event);
  assert.equal(event.blocked,true);
});

async function localFixture({owned = true, stop = async () => ({state:'stopped'}), platform = 'darwin', windowsTitleBar = false, loadingScreen, startupMessage, beforeWorkspace, updates, workspacePreload, prewarmLocalRuntime = false, existingInstall = false, pendingUpdates = false, prepareBundledCore, beforeBoot, beforeStart, packaged = false, expectedCoreVersion, recoverableSetup} = {}) {
  const app = new EventEmitter(), stops = [], menus = [], windows = [], handlers = {};
  let boot, quit = 0, ready = 0, builtMenu = null;
  Object.assign(app, {isPackaged: packaged, setName(){}, commandLine:{hasSwitch:()=>true}, getPath:()=>'/task/one', getVersion:()=> '0.1.17',
    requestSingleInstanceLock:()=>true, quit:()=>{quit++;},
    whenReady:()=>({then:fn=>{boot=fn;return {catch(){}};}})});
  class Window extends EventEmitter {
    constructor(options) {
      super(); this.options = options; windows.push(this);
      this.webContents = new EventEmitter(); this.webContents.setWindowOpenHandler=()=>{};
      this.webContents.send = (channel, value) => { this.fullscreenEvent = [channel, value]; };
      this.webContents.executeJavaScript = async code => { this.progressCode = code; };
    }
    async loadURL(url) { this.url = url; } close() {} setTitle() {}
    setMenu(menu) { this.menu = menu; }
    getContentSize() { return [1280, 800]; }
    setTitleBarOverlay(overlay) { this.overlay = overlay; }
    setBackgroundColor(color) { this.backgroundColor = color; }
    setFullScreen(value) {
      this.fullScreen = Boolean(value);
      this.emit(value ? 'enter-full-screen' : 'leave-full-screen');
    }
    isFullScreen() { return Boolean(this.fullScreen); }
    isDestroyed() { return false; }
  }
  const electron = {app, BrowserWindow:Window,
    Menu:{
      buildFromTemplate:x=>x,
      setApplicationMenu(menu) { builtMenu = menu; menus.push(menu); },
      getApplicationMenu() {
        return { getMenuItemById(id) {
          const item = builtMenu?.find(entry => entry.id === id);
          if (!item) return null;
          return { submenu: item.submenu ? { popup(options) { item.popped = options; } } : undefined };
        } };
      },
    },
    dialog:{showErrorBox(){}}, shell:{}, session:{defaultSession:{clearCache:async()=>{}}},
    ipcMain:{handle(channel, fn) { handlers[channel] = fn; }}, systemPreferences:{}, nativeTheme:{}, nativeImage:{}};
  const runtime = {owned,pid:123,process_created:456,home:'/task/home',cli:{file:'integral',args:[]},web_url:'http://127.0.0.1:19006'};
  const module = {exports:{}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../lib/host.js'),'utf8'), {
    module, __dirname:path.join(__dirname,'../lib'), URL,
    process:{argv:['electron','main'],env:{},platform,resourcesPath:'/task/resources'},
    require:id=>{
      if(id==='electron')return electron;
      if(id==='node:path')return platform==='win32'?path.win32:path.posix;
      if(id==='node:fs')return {mkdirSync(){},chmodSync(){},existsSync:file=>path.win32.basename(file)==='core' ? existingInstall : path.win32.basename(file)==='runtime-updates' ? pendingUpdates : false};
      if(id==='./core-runtime')return {prepareBundledCore,startCore:async ({onProgress,expectedVersion})=>{await beforeStart?.(expectedVersion);if(startupMessage)onProgress(startupMessage);return runtime;},runCli:async (cli,args)=>{stops.push({cli,args});return stop();}};
      if(id==='./setup-window' && recoverableSetup)return {recoverableSetup};
      if(id==='./theme-icons')return {createThemeIcons:()=>({start(){},current:()=>null})};
      if(id==='./permissions')return {createPermissions:()=>({})};
      return require(id.startsWith('./')?path.join(__dirname,'../lib',id):id);
    },
  });
  const control = module.exports.runDesktop({mode:'local',windowsTitleBar,loadingScreen,updates,workspacePreload,prewarmLocalRuntime,beforeBoot,expectedCoreVersion,helpMenuItems:[{label:'Check for Updates…'}],onReady:()=>{ready++;},beforeWorkspace:async context=>{await beforeWorkspace?.({...context,windows});}});
  await boot();
  return {control,app,runtime,stops,menus,windows,handlers,ready,quit:()=>quit};
}

test('trusted product initialization precedes workspace creation', async () => {
  let called = 0;
  const f = await localFixture({beforeWorkspace:async ({runtime,windows})=>{
    called++; assert.equal(runtime.home,'/task/home');
    assert.equal(windows.length,1,'Only the sandboxed progress window may exist before initialization');
  }});
  assert.equal(called,1); assert.equal(f.windows.length,2);
});

test('startup progress updates the status as text inside a sandboxed window', async () => {
  const message = 'Downloading workspace components...';
  const f = await localFixture({startupMessage:message});
  const splash = f.windows[0];
  assert.equal(splash.options.webPreferences.sandbox,true);
  assert.equal(splash.options.webPreferences.nodeIntegration,false);
  assert.match(decodeURIComponent(splash.url), /role="status"/);
  let text;
  vm.runInNewContext(splash.progressCode, {document:{
    querySelector: selector => {assert.equal(selector,'[role="status"]');return {replaceChildren:value=>{text=value;}};},
    createTextNode: value => value,
  }});
  assert.equal(text,message);
});

test('update preparation serializes a confirmed owned-engine shutdown and exposes a native menu', async () => {
  let finish;
  const f = await localFixture({stop:()=>new Promise(resolve=>{finish=resolve;})});
  const a=f.control.stopRuntime({requireExclusive:true}), b=f.control.stopRuntime({requireExclusive:true});
  assert.equal(f.stops.length,1);
  assert.equal(f.ready,1);
  assert.equal(f.menus[0].at(-1).submenu[0].label,'Check for Updates…');
  assert.deepEqual(Array.from(f.stops[0].args),['stop','--home','/task/home','--json','--if-pid','123','--if-created','456']);
  finish({state:'stopped'}); await Promise.all([a,b]);
  assert.equal(f.runtime.owned,false);
  await f.control.stopRuntime({requireExclusive:true});
  assert.equal(f.stops.length,1);
});

test('updates cannot stop an externally owned runtime or treat a live status response as shutdown', async () => {
  const external=await localFixture({owned:false});
  await assert.rejects(external.control.stopRuntime({requireExclusive:true}),/Another process/);
  assert.equal(external.stops.length,0);
  const running=await localFixture({stop:async()=>({state:'ready'})});
  await assert.rejects(running.control.stopRuntime({requireExclusive:true}),/still running/);
  assert.equal(running.runtime.owned,true);
  let prevented=false;
  running.app.emit('before-quit',{preventDefault:()=>{prevented=true;}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(prevented,true);
  assert.equal(running.quit(),0);
});

function trustedEvent(win) {
  win.webContents.mainFrame = { url: 'http://127.0.0.1:19006/' };
  return { sender: win.webContents, senderFrame: win.webContents.mainFrame };
}

test('Windows title bar recolors the native caption and pops the installed menu', async () => {
  const f = await localFixture({ platform: 'win32', windowsTitleBar: true, loadingScreen: { backgroundColor: '#171717', title: 'Integral | one' } });
  const splash = f.windows[0];
  const main = f.windows[1];
  assert.equal(splash.options.titleBarStyle, 'hidden');
  assert.equal(splash.menu, null);
  assert.equal(splash.options.autoHideMenuBar, true);
  assert.equal(splash.options.backgroundColor, '#171717');
  assert.deepEqual(splash.options.titleBarOverlay, { color: '#171717', symbolColor: '#ededed', height: 32 });
  assert.equal(main.options.titleBarStyle, 'hidden');
  assert.equal(main.options.autoHideMenuBar, true);
  assert.equal(main.options.backgroundColor, '#1a1a1a');
  assert.deepEqual(main.options.titleBarOverlay, { color: '#1a1a1a', symbolColor: '#ededed', height: 32 });
  const argument = main.options.webPreferences.additionalArguments[0];
  const bar = f.menus[0].filter(item => item.id);
  assert.equal(Array.from(bar, item => item.id).join(','), 'file,edit,view,help');
  const edit = bar.find(item => item.id === 'edit');
  const editRoles = edit.submenu.map(item => item.role).filter(Boolean);
  assert.equal(Array.from(editRoles).join(','), 'undo,redo,cut,copy,paste,pasteAndMatchStyle,delete');
  assert.equal(edit.submenu.some(item => item.role === 'selectAll' || item.label === 'Settings'), false);
  const viewRoles = bar.find(item => item.id === 'view').submenu.map(item => item.role).filter(Boolean);
  assert.equal(Array.from(viewRoles).join(','), 'resetZoom,zoomIn,zoomOut');
  assert.equal(bar.some(item => item.role === 'windowMenu' || item.id === 'window'), false);
  assert.deepEqual(JSON.parse(argument.slice('--integral-window-chrome='.length)).menus.map(menu => menu.id),
    ['file', 'edit', 'view', 'help']);
  const event = trustedEvent(main);
  assert.equal(await f.handlers['integral:window-chrome-popup'](event, 'file', 12, 32), true);
  const popped = f.menus[0].find(item => item.id === 'file').popped;
  assert.equal(popped.window, main);
  assert.equal(popped.x, 12);
  assert.equal(popped.y, 32);
  assert.equal(await f.handlers['integral:window-chrome-popup'](event, 'tools', 12, 32), null);
  assert.equal(await f.handlers['integral:window-chrome-popup'](event, 'window', 12, 32), null);
  assert.equal(await f.handlers['integral:window-chrome-theme'](event, 'light'), '#fafafa');
  assert.deepEqual(main.overlay, { color: '#fafafa', symbolColor: '#0b0b0c', height: 32 });
  assert.equal(main.backgroundColor, '#fafafa');
  assert.equal(await f.handlers['integral:window-chrome-theme'](event, 'blue'), null);
  assert.equal(f.handlers['integral:window-chrome-fullscreen'], undefined);
  await assert.rejects(f.handlers['integral:window-chrome-popup']({ sender: {}, senderFrame: event.senderFrame }, 'file', 12, 32), /Untrusted/);
});

test('Mac and a framed Windows window keep the system title bar', async () => {
  const mac = await localFixture({ platform: 'darwin', windowsTitleBar: true });
  assert.equal(mac.windows[0].options.titleBarStyle, undefined);
  assert.equal(mac.windows.at(-1).options.titleBarStyle, undefined);
  assert.equal(mac.windows.at(-1).options.backgroundColor, '#ffffff');
  const macView = mac.menus[0].find(item => item.id === 'view');
  assert.equal(macView.submenu.some(item => item.role === 'togglefullscreen'), true);
  assert.equal(mac.handlers['integral:window-chrome-popup'], undefined);
  const framed = await localFixture({ platform: 'win32' });
  assert.equal(framed.windows[0].options.titleBarStyle, undefined);
  assert.equal(framed.windows.at(-1).options.titleBarStyle, undefined);
  assert.equal(framed.windows.at(-1).options.autoHideMenuBar, undefined);
  assert.equal(framed.handlers['integral:window-chrome-theme'], undefined);
});

test('a second launch focuses the existing window without changing its runtime home', async () => {
 const f=await localFixture();const window=f.windows.at(-1);let shown=0,focused=0;
 window.show=()=>shown++;window.focus=()=>focused++;
 f.app.emit('second-instance',{},['--home=/different-home']);
 assert.equal(shown,1);assert.equal(focused,1);assert.equal(f.runtime.home,'/task/home');
});

test('update state and checks are restricted to the owned main frame', async () => {
 let checks=0,unsubscribed=false,publish;
 const f=await localFixture({updates:{state:()=>({status:'ready',version:'fixture'}),check:()=>{checks++;},subscribe:fn=>{publish=fn;return()=>{unsubscribed=true;};}}});
 const window=f.windows.at(-1);window.webContents.mainFrame={url:f.runtime.web_url+'/apps'};
 const event={sender:window.webContents,senderFrame:window.webContents.mainFrame};
 assert.equal((await f.handlers['integral:updates-state'](event)).status,'ready');
 await assert.rejects(()=>f.handlers['integral:updates-check']({...event,senderFrame:{url:event.senderFrame.url}}),/Untrusted/);
 assert.equal(checks,0);await f.handlers['integral:updates-check'](event);assert.equal(checks,1);
 let sent;window.webContents.send=(channel,state)=>{sent={channel,state};};publish({status:'available'});assert.equal(sent.channel,'integral:updates-state');
 f.app.emit('will-quit');assert.equal(unsubscribed,true);
});

test('trusted local distribution preload retains the sandbox and context isolation', async () => {
  const f = await localFixture({workspacePreload:'/owned/distribution/workspace-preload.js'});
  const preferences=f.windows.at(-1).options.webPreferences;
  assert.equal(preferences.preload,'/owned/distribution/workspace-preload.js');
  assert.equal(preferences.sandbox,true);
  assert.equal(preferences.contextIsolation,true);
  assert.equal(preferences.nodeIntegration,false);
});

test('fresh packaged setup overlaps account sign-in, then serializes Core startup', async () => {
  const order = [];
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const result = localFixture({
    packaged: true, prewarmLocalRuntime: true,
    prepareBundledCore: ({resources}) => {
      assert.equal(resources, '/task/resources'); order.push('prewarm-start');
      return {result: pending, cancel: () => order.push('cancel')};
    },
    beforeBoot: async () => { order.push('account-setup'); },
    beforeStart: async () => { order.push('actual-start'); },
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(order, ['prewarm-start', 'account-setup']);
  finish(true);
  await result;
  assert.deepEqual(order, ['prewarm-start', 'account-setup', 'actual-start']);
});
test('existing home or pending runtime updates skip dependency prewarm', async () => {
  for (const platform of ['darwin', 'win32']) for (const fixture of [{existingInstall: true}, {pendingUpdates: true}, {packaged: false}]) {
    let started = 0;
    await localFixture({platform, packaged: true, prewarmLocalRuntime: true, ...fixture,
      prepareBundledCore: () => assert.fail('Not a fresh package'), beforeStart: () => { started++; }});
    assert.equal(started, 1);
  }
});
test('a failed dependency prewarm never prevents ordinary verified startup', async () => {
  let started = 0;
  await localFixture({packaged: true, prewarmLocalRuntime: true,
    prepareBundledCore: () => ({result: Promise.resolve(false), cancel(){}}),
    beforeStart: () => { started++; }});
  assert.equal(started, 1);
});

test('account setup failure cancels an outstanding dependency prewarm', async () => {
  let cancelled = 0;
  await assert.rejects(localFixture({
    packaged: true, prewarmLocalRuntime: true,
    prepareBundledCore: () => ({result: new Promise(() => {}), cancel: () => { cancelled++; }}),
    beforeBoot: async () => { throw new Error('Account setup cancelled'); },
    beforeStart: () => assert.fail('Account failure must not start Core'),
  }), /Account setup cancelled/);
  assert.equal(cancelled, 1);
});

test('selected Core version survives both ordinary and recoverable startup after prewarm', async () => {
  for (const recovery of [false, true]) {
    let version;
    await localFixture({
      packaged: true, prewarmLocalRuntime: true,
      prepareBundledCore: () => ({result: Promise.resolve(true), cancel(){}}),
      expectedCoreVersion: () => '0.1.1',
      loadingScreen: recovery ? {recovery:true} : undefined,
      recoverableSetup: async ({start}) => start(() => {}),
      beforeStart: (expected) => { version = expected; },
    });
    assert.equal(version, '0.1.1');
  }
});
