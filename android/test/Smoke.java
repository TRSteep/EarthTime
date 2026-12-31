package org.trsteep.earthtime.test;
import android.app.*;
import android.os.*;
import android.content.*;
import android.webkit.WebView;
import android.view.*;
import java.util.concurrent.*;

public class Smoke extends Instrumentation {
 private WebView web;
 private float[] labelPair;
 private String scenario="full";
 @Override public void onCreate(Bundle args) { super.onCreate(args); if(args!=null)scenario=args.getString("scenario","full"); start(); }
 private String js(String code) throws Exception {
  CountDownLatch latch=new CountDownLatch(1); String[] value={null};
  runOnMainSync(() -> web.evaluateJavascript(code, result -> {value[0]=result; latch.countDown();}));
  if (!latch.await(15,TimeUnit.SECONDS)) throw new Exception("JavaScript timeout");
  return value[0];
 }
 private void check(String code) throws Exception { if (!"true".equals(js(code))) throw new Exception("Failed: "+code+" => "+js(code)); }
 private void await(String code) throws Exception {
  for(int i=0;i<120;i++){if("true".equals(js(code)))return;Thread.sleep(500);}
  throw new Exception("Timed out: "+code+" => "+js(code)+" state="+js("JSON.stringify({reloading:window.__reloading,status:document.getElementById('load-status')?.textContent,hidden:document.getElementById('load-status')?.hidden,scale:visualViewport.scale,tap:window.__tapEvents,pressed:document.getElementById('rotate')?.getAttribute('aria-pressed')})"));
 }
 private void tap(String id) throws Exception {
  org.json.JSONArray point=new org.json.JSONArray(js("(()=>{const r=document.getElementById('"+id+"').getBoundingClientRect();return [(r.left+r.width/2)/innerWidth,(r.top+r.height/2)/innerHeight];})()"));
  js("window.__tapEvents=[];for(const type of ['pointerdown','pointerup','click'])document.addEventListener(type,e=>window.__tapEvents.push({type,target:e.target.closest('button')?.id,x:e.clientX,y:e.clientY}),{once:true,capture:true})");
  int[] location=new int[2];runOnMainSync(()->web.getLocationOnScreen(location));
  float x=location[0]+(float)point.getDouble(0)*web.getWidth(),y=location[1]+(float)point.getDouble(1)*web.getHeight();
  long down=SystemClock.uptimeMillis();
  MotionEvent press=MotionEvent.obtain(down,down,MotionEvent.ACTION_DOWN,x,y,0);press.setSource(InputDevice.SOURCE_TOUCHSCREEN);sendPointerSync(press);press.recycle();Thread.sleep(50);
  MotionEvent release=MotionEvent.obtain(down,SystemClock.uptimeMillis(),MotionEvent.ACTION_UP,x,y,0);release.setSource(InputDevice.SOURCE_TOUCHSCREEN);sendPointerSync(release);release.recycle();
  Thread.sleep(200);
  android.util.Log.i("EarthTimeTest","tap-"+id+"="+js("JSON.stringify({events:window.__tapEvents,width:innerWidth,height:innerHeight,pressed:document.getElementById('rotate').getAttribute('aria-pressed')})"));
 }
 private void capture(Activity activity,String filename) throws Exception {
  android.graphics.Bitmap image=getUiAutomation().takeScreenshot();
  if(image!=null){try(java.io.FileOutputStream file=new java.io.FileOutputStream(new java.io.File(activity.getExternalFilesDir(null),filename))){image.compress(android.graphics.Bitmap.CompressFormat.PNG,100,file);}image.recycle();}
 }
 private void multi(long down, int action, float distance, int count) {
  MotionEvent.PointerProperties[] props=new MotionEvent.PointerProperties[count];
  MotionEvent.PointerCoords[] coords=new MotionEvent.PointerCoords[count];
  for(int i=0;i<count;i++) {
   props[i]=new MotionEvent.PointerProperties(); props[i].id=i; props[i].toolType=MotionEvent.TOOL_TYPE_FINGER;
   coords[i]=new MotionEvent.PointerCoords(); coords[i].x=web.getWidth()*.5f+(i==0?-distance:distance); coords[i].y=web.getHeight()*.35f; if(labelPair!=null){coords[i].x=labelPair[i*2]+(i==0?-1:1)*(distance-web.getWidth()*.1f);coords[i].y=labelPair[i*2+1];}
   coords[i].pressure=1; coords[i].size=1;
   if(i==2){coords[i].x=web.getWidth()*.5f;coords[i].y=web.getHeight()*.48f;}
  }
  MotionEvent event=MotionEvent.obtain(down,SystemClock.uptimeMillis(),action,count,props,coords,0,0,1,1,0,0,android.view.InputDevice.SOURCE_TOUCHSCREEN,0);
  sendPointerSync(event); event.recycle();
 }
 @Override public void onStart() {
  Bundle result=new Bundle();
  try {
   Intent intent=new Intent().setClassName("org.trsteep.earthtime","org.trsteep.earthtime.MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
   Activity activity=startActivitySync(intent);
   runOnMainSync(() -> web=(WebView)((android.view.ViewGroup)((android.view.ViewGroup)activity.findViewById(android.R.id.content)).getChildAt(0)).getChildAt(0));
   boolean ready=false;
   for(int i=0;i<90;i++) { Thread.sleep(1000); if("true".equals(js("!!document.getElementById('load-status')?.hidden"))) {ready=true;break;} }
   if(!ready) throw new Exception("Assets did not load: "+js("document.body.innerText"));
   if(scenario.equals("upgrade-seed")){
    check("(document.getElementById('reaction-speed').value='0.55',document.getElementById('reaction-speed').dispatchEvent(new Event('input')),localStorage.getItem('earthtime.reaction')==='0.55' || JSON.parse(localStorage.getItem('earthtime.reaction.v2'))?.value===0.55)");
    js("if(document.getElementById('keep-awake').checked)document.getElementById('keep-awake').click();if(document.getElementById('sunlight').checked)document.getElementById('sunlight-tool').click()");
    check("!document.getElementById('keep-awake').checked && !document.getElementById('sunlight').checked");
    Thread.sleep(2000); // Allow WebView's backing store to flush before instrumentation exits.
    result.putString("stream","PASS: upgrade settings seeded in installed baseline\n");finish(Activity.RESULT_OK,result);return;
   }
   if(scenario.equals("upgrade-check")){
    check("document.querySelector('.version').textContent==='Android 1.2.3'");
    android.util.Log.i("EarthTimeTest","upgradePreferences="+js("JSON.stringify({speed:document.getElementById('reaction-speed').value,awake:document.getElementById('keep-awake').checked,sunlight:document.getElementById('sunlight').checked,legacy:localStorage.getItem('earthtime.reaction'),saved:localStorage.getItem('earthtime.reaction.v2')})"));
    check("document.getElementById('reaction-speed').value==='0.55'");
    check("!document.getElementById('keep-awake').checked");
    check("!document.getElementById('sunlight').checked");
    check("(document.getElementById('reaction-reset').click(),localStorage.getItem('earthtime.reaction')===null && JSON.parse(localStorage.getItem('earthtime.reaction.v2')).source==='default')");
    result.putString("stream","PASS: Android update retains user settings and resets saved speed\n");finish(Activity.RESULT_OK,result);return;
   }
   String previewMs=js("document.getElementById('globe').dataset.previewMs");
   boolean backgroundReady=false;
   for(int i=0;i<120;i++){if("true".equals(js("!document.getElementById('terrain-detail').disabled && document.getElementById('globe').dataset.baseReady==='true' && document.getElementById('globe').dataset.nightReady==='true' && document.getElementById('globe').dataset.cloudsReady==='true'"))){backgroundReady=true;break;}Thread.sleep(500);}
   if(!backgroundReady)throw new Exception("Background assets: "+js("JSON.stringify(document.getElementById('globe').dataset)+' '+document.getElementById('detail-status').textContent"));
   check("!document.getElementById('globe').dataset.shaderError");
   check("Number(document.getElementById('globe').dataset.previewMs)<Number(document.getElementById('globe').dataset.terrainMs)");
   check("!performance.getEntriesByType('resource').some(r=>r.name.includes('/textures/earth-'))");
   check("document.getElementById('globe').dataset.gpuCompression==='true'");
   android.util.Log.i("EarthTimeTest","previewMs="+previewMs+" terrainMs="+js("document.getElementById('globe').dataset.terrainMs"));
   check("document.documentElement.classList.contains('phone')");
   check("document.documentElement.scrollWidth<=innerWidth");
   check("document.querySelector('canvas').width>0");
   // Start the first finger on a live label, the second on canvas. This was
   // absent from the original tests and used to split a single gesture.
   js("window.__labelTouches=[];document.getElementById('globe').addEventListener('pointerdown',e=>window.__labelTouches.push(!!e.target.closest('.city-label')),{capture:true})");
   org.json.JSONArray point=new org.json.JSONArray(js("(()=>{const b=[...document.querySelectorAll('.city-label:not([hidden])')][0];const r=b.getBoundingClientRect();return [(r.left+r.width/2)/innerWidth,(r.top+r.height/2)/innerHeight];})()"));
   int[] location=new int[2];runOnMainSync(()->web.getLocationOnScreen(location));
   labelPair=new float[]{location[0]+(float)point.getDouble(0)*web.getWidth(),location[1]+(float)point.getDouble(1)*web.getHeight(),location[0]+20,location[1]+web.getHeight()*.32f};
   String selectedBefore=js("document.getElementById('selected-name').textContent");
   long labelDown=SystemClock.uptimeMillis();
   multi(labelDown,MotionEvent.ACTION_DOWN,web.getWidth()*.1f,1);
   multi(labelDown,MotionEvent.ACTION_POINTER_DOWN|(1<<MotionEvent.ACTION_POINTER_INDEX_SHIFT),web.getWidth()*.1f,2);
   for(int i=1;i<=8;i++){multi(labelDown,MotionEvent.ACTION_MOVE,web.getWidth()*(.1f+.002f*i),2);Thread.sleep(16);}
   multi(labelDown,MotionEvent.ACTION_POINTER_UP|(1<<MotionEvent.ACTION_POINTER_INDEX_SHIFT),web.getWidth()*.116f,2);
   multi(labelDown,MotionEvent.ACTION_UP,web.getWidth()*.116f,1);
   labelPair=null;
   check("window.__labelTouches.length===2 && window.__labelTouches[0]===true");
   if(!selectedBefore.equals(js("document.getElementById('selected-name').textContent")))throw new Exception("Label pinch selected a city");
   // A third finger must not leave the two remaining fingers in NONE state.
   long tripleDown=SystemClock.uptimeMillis();
   multi(tripleDown,MotionEvent.ACTION_DOWN,web.getWidth()*.1f,1);
   multi(tripleDown,MotionEvent.ACTION_POINTER_DOWN|(1<<MotionEvent.ACTION_POINTER_INDEX_SHIFT),web.getWidth()*.1f,2);
   multi(tripleDown,MotionEvent.ACTION_POINTER_DOWN|(2<<MotionEvent.ACTION_POINTER_INDEX_SHIFT),web.getWidth()*.1f,3);
   multi(tripleDown,MotionEvent.ACTION_POINTER_UP|(2<<MotionEvent.ACTION_POINTER_INDEX_SHIFT),web.getWidth()*.1f,3);
   Thread.sleep(700);
   double tripleBefore=Double.parseDouble(js("Number(document.getElementById('globe').dataset.cameraDistance)"));
   for(int i=1;i<=8;i++){multi(tripleDown,MotionEvent.ACTION_MOVE,web.getWidth()*(.1f+.008f*i),2);Thread.sleep(16);}
   multi(tripleDown,MotionEvent.ACTION_POINTER_UP|(1<<MotionEvent.ACTION_POINTER_INDEX_SHIFT),web.getWidth()*.164f,2);
   multi(tripleDown,MotionEvent.ACTION_UP,web.getWidth()*.164f,1);
   Thread.sleep(700);
   if(!(Double.parseDouble(js("Number(document.getElementById('globe').dataset.cameraDistance)"))<tripleBefore-.1))throw new Exception("Native three-to-two pinch did not resume");
   check("document.getElementById('sunlight').checked");
   check("document.getElementById('reaction-speed').value==='1.15'");
   check("localStorage.getItem('earthtime.reaction.v2')===null && localStorage.getItem('earthtime.reaction')===null && localStorage.getItem('earthtime.awake')===null");
   check("EarthTimeAndroid.timezone()!=='Asia/Yekaterinburg' || document.getElementById('selected-name').textContent==='Уфа'");
   check("document.getElementById('keep-awake').checked");
   if((activity.getWindow().getAttributes().flags & android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)==0) throw new Exception("Keep awake default missing");
   String inactiveRotate=js("getComputedStyle(document.getElementById('rotate')).backgroundColor");
   try(java.io.InputStream source=getContext().getAssets().open("label-probe.js")){
    java.io.ByteArrayOutputStream code=new java.io.ByteArrayOutputStream();byte[] buffer=new byte[4096];int length;
    while((length=source.read(buffer))!=-1)code.write(buffer,0,length);
    js(new String(code.toByteArray(),java.nio.charset.StandardCharsets.UTF_8));
   }
   check("document.getElementById('globe').dataset.labelRenderer==='webgl'");
   check("[...document.querySelectorAll('.city-label')].every(label=>getComputedStyle(label).opacity==='0')");
   js("startLabelProbe()");
   check("(document.getElementById('rotate').click(),document.getElementById('rotate').getAttribute('aria-pressed')==='true')");
   js("window.__labelProbe=[];(()=>{const label=document.querySelector('.city-label.selected:not([hidden])')||document.querySelector('.city-label:not([hidden])');let frames=0;const sample=()=>{window.__labelProbe.push(label.hidden?null:label.style.transform);if(++frames<60)requestAnimationFrame(sample);};requestAnimationFrame(sample);})()");
   for(int i=0;i<100;i++){if("true".equals(js("window.__labelProbe.length===60")))break;Thread.sleep(100);}
   check("(()=>{const a=window.__labelProbe.filter(x=>x!==null);return a.length>30 && a.filter((x,i)=>i>0&&x===a[i-1]).length<a.length*.2;})()");
   check("(finishLabelProbe(),labelProbe.frames>=30 && labelProbe.labelsChecked>30 && labelProbe.errors.length===0 && labelProbe.maxAnchorError<0.08 && labelProbe.maxTargetError<0.08)");
   android.util.Log.i("EarthTimeTest","rotationLabelSync="+js("JSON.stringify(labelProbe)"));
   capture(activity,"qa-label-rotation.png");
   js("startLabelProbe()");
   check("[...document.querySelectorAll('.phone-nav button')].every(b=>b.getBoundingClientRect().height>=48)");
   // Real touch input through Android's input dispatcher, rather than DOM events.
   int width=web.getWidth(), height=web.getHeight();
   long down=SystemClock.uptimeMillis();
   sendPointerSync(MotionEvent.obtain(down,down,MotionEvent.ACTION_DOWN,width*.5f,height*.35f,0));
   for(int i=1;i<=12;i++) {
    sendPointerSync(MotionEvent.obtain(down,SystemClock.uptimeMillis(),MotionEvent.ACTION_MOVE,width*(.5f+.02f*i),height*.35f,0)); Thread.sleep(16);
   }
   sendPointerSync(MotionEvent.obtain(down,SystemClock.uptimeMillis(),MotionEvent.ACTION_UP,width*.74f,height*.35f,0));
   check("document.getElementById('rotate').getAttribute('aria-pressed')==='false'");
   js("document.getElementById('rotate').click()");
   check("document.getElementById('rotate').getAttribute('aria-pressed')==='true'");
   down=SystemClock.uptimeMillis();
   multi(down,MotionEvent.ACTION_DOWN,width*.1f,1);
   multi(down,MotionEvent.ACTION_POINTER_DOWN | (1<<MotionEvent.ACTION_POINTER_INDEX_SHIFT),width*.1f,2);
   for(int i=1;i<=12;i++) { multi(down,MotionEvent.ACTION_MOVE,width*(.1f+.008f*i),2);Thread.sleep(16); }
   multi(down,MotionEvent.ACTION_POINTER_UP | (1<<MotionEvent.ACTION_POINTER_INDEX_SHIFT),width*.196f,2);
   multi(down,MotionEvent.ACTION_UP,width*.196f,1);
   for(int cycle=0;cycle<8;cycle++) {
    down=SystemClock.uptimeMillis();multi(down,MotionEvent.ACTION_DOWN,width*.1f,1);
    multi(down,MotionEvent.ACTION_POINTER_DOWN | (1<<MotionEvent.ACTION_POINTER_INDEX_SHIFT),width*.1f,2);
    for(int i=1;i<=8;i++){multi(down,MotionEvent.ACTION_MOVE,width*(.1f+.008f*i),2);Thread.sleep(16);}
    multi(down,MotionEvent.ACTION_POINTER_UP | (1<<MotionEvent.ACTION_POINTER_INDEX_SHIFT),width*.164f,2);
    multi(down,MotionEvent.ACTION_UP,width*.164f,1);
   }
   boolean tilesReady=false;
   for(int i=0;i<120;i++){if("true".equals(js("Number(document.getElementById('globe').dataset.tileCount)>0 && Number(document.getElementById('globe').dataset.terrainVertices)>=131000"))){tilesReady=true;break;}Thread.sleep(500);}
   if(!tilesReady)throw new Exception("No close-up tiles: "+js("JSON.stringify(document.getElementById('globe').dataset)"));
   check("Number(document.getElementById('globe').dataset.tileBytes)<=48*1024*1024 && Number(document.getElementById('globe').dataset.tileCount)<=12");
   check("(finishLabelProbe(),labelProbe.frames>5 && labelProbe.labelsChecked>5 && labelProbe.errors.length===0 && labelProbe.maxAnchorError<0.08 && labelProbe.maxTargetError<0.08)");
   android.util.Log.i("EarthTimeTest","gestureLabelSync="+js("JSON.stringify(labelProbe)"));
   check("!document.getElementById('globe').dataset.shaderError");
   Thread.sleep(500);
   check("document.getElementById('rotate').getAttribute('aria-pressed')==='true'");
   tap("rotate");
   await("document.getElementById('rotate').getAttribute('aria-pressed')==='false'");
   await("getComputedStyle(document.getElementById('rotate')).backgroundColor==="+inactiveRotate);
   if(!"true".equals(js("visualViewport.scale===1 && document.documentElement.scrollWidth<=innerWidth"))) throw new Exception("Viewport: "+js("JSON.stringify({scale:visualViewport.scale,w:innerWidth,sw:document.documentElement.scrollWidth,dpr:devicePixelRatio})"));
   check("(document.getElementById('fullscreen-tool').click(),document.documentElement.classList.contains('immersive'))");
   check("getComputedStyle(document.querySelector('.masthead')).display==='none' && getComputedStyle(document.querySelector('.phone-nav')).display==='none'");
   check("[...document.querySelectorAll('.tools button')].map(b=>b.id).join(',')==='phone-city,reset,rotate,sunlight-tool,labels,fullscreen-tool'");
   check("[...document.querySelectorAll('.tools button')].every(b=>b.getBoundingClientRect().width>0)");
   check("(document.getElementById('reset').click(),document.getElementById('clock-error').hidden)");
   check("[...document.querySelectorAll('.tools button')].every(b=>{const r=b.getBoundingClientRect(),i=b.querySelector('svg').getBoundingClientRect();return Math.abs((r.left+r.right-i.left-i.right)/2)<1 && Math.abs((r.top+r.bottom-i.top-i.bottom)/2)<1})");
   check("(document.querySelectorAll('.city-row')[5].click(),document.getElementById('phone-city').click(),EarthTimeAndroid.timezone()!=='Asia/Yekaterinburg'||document.getElementById('selected-name').textContent==='Уфа')");
   sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);Thread.sleep(500);
   check("!document.documentElement.classList.contains('immersive')");
   check("document.querySelectorAll('.city-row').length===57");
   check("document.getElementById('city-list').innerText.includes('Уфа')");
   String before=js("document.getElementById('utc-time').textContent"); Thread.sleep(2100);
   if(before.equals(js("document.getElementById('utc-time').textContent"))) throw new Exception("Clock stopped");
   check("(document.querySelector('[data-panel=cities]').click(),document.documentElement.dataset.panel==='cities')");
   check("(document.querySelector('.city-row').click(),document.documentElement.dataset.panel==='globe')");
   check("(document.querySelector('[data-panel=settings]').click(),document.documentElement.dataset.panel==='settings')");
   check("(document.getElementById('sunlight-tool').click(),!document.getElementById('sunlight').checked && document.getElementById('sunlight-tool').getAttribute('aria-pressed')==='false')");
   check("(document.getElementById('sunlight-tool').click(),!document.getElementById('solar-options').hidden)");
   check("(document.getElementById('reaction-speed').value='0.3',document.getElementById('reaction-speed').dispatchEvent(new Event('input')),JSON.parse(localStorage.getItem('earthtime.reaction.v2')).source==='user' && JSON.parse(localStorage.getItem('earthtime.reaction.v2')).value===0.3)");
   check("(document.getElementById('keep-awake').click(),!document.getElementById('keep-awake').checked)");
   Thread.sleep(300);
   if((activity.getWindow().getAttributes().flags & android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)!=0) throw new Exception("Keep awake disable failed");
   check("(document.getElementById('terrain-bathymetry').click(),document.getElementById('terrain-bathymetry').checked)");
   check("!document.getElementById('terrain-detail').disabled");
   sendKeyDownUpSync(KeyEvent.KEYCODE_BACK); Thread.sleep(700);
   check("document.documentElement.dataset.panel==='globe'");
   check("document.getElementById('clock-error').hidden");
   check("(()=>{const a=[...document.querySelectorAll('.globe-labels button:not([hidden])')].map(e=>e.getBoundingClientRect());return a.every((r,i)=>a.slice(i+1).every(s=>r.right<=s.left||s.right<=r.left||r.bottom<=s.top||s.bottom<=r.top));})()");
   check("performance.getEntriesByType('resource').some(r=>r.name.includes('/imagery/tiles/2/'))");
   js("(document.getElementById('sunlight').checked&&document.getElementById('sunlight-tool').click(),document.getElementById('terrain-bathymetry').checked&&document.getElementById('terrain-bathymetry').click(),document.getElementById('phone-city').click())");
   Thread.sleep(4000);
   check("(document.getElementById('labels').click(),[...document.querySelectorAll('.city-label')].every(label=>label.hidden))");
   js("document.getElementById('labels').click()");Thread.sleep(200);
   check("document.querySelectorAll('.city-label:not([hidden])').length>0");
   // A native touch interrupts an ongoing flight before the controller sees it.
   js("window.__flightTouch=false;document.getElementById('globe').addEventListener('pointerdown',()=>window.__flightTouch=true,{once:true,capture:true});document.querySelector('.city-row').click()");
   down=SystemClock.uptimeMillis();
   sendPointerSync(MotionEvent.obtain(down,down,MotionEvent.ACTION_DOWN,width*.5f,height*.35f,0));
   Thread.sleep(350);
   check("window.__flightTouch");
   js("window.__held=[...document.querySelectorAll('.city-label')].map(e=>[new DOMMatrixReadOnly(e.style.transform).m41,new DOMMatrixReadOnly(e.style.transform).m42])");
   Thread.sleep(1200);
   check("[...document.querySelectorAll('.city-label')].every((e,i)=>{const m=new DOMMatrixReadOnly(e.style.transform),p=window.__held[i];return Math.hypot(m.m41-p[0],m.m42-p[1])<0.05})");
   sendPointerSync(MotionEvent.obtain(down,SystemClock.uptimeMillis(),MotionEvent.ACTION_UP,width*.5f,height*.35f,0));
   // Exercise real WebGL context loss, recovery and first restored render twice.
   check("(window.__gl=document.querySelector('#globe canvas').getContext('webgl2'),window.__lose=__gl.getExtension('WEBGL_lose_context'),!!__lose)");
   for(int cycle=0;cycle<2;cycle++){
    js("__lose.loseContext()");await("__gl.isContextLost() && document.getElementById('globe').dataset.contextState==='lost' && !document.getElementById('load-status').hidden");
    js("__lose.restoreContext()");await("!__gl.isContextLost() && document.getElementById('globe').dataset.contextState==='ready' && document.getElementById('load-status').hidden");
    check("!document.getElementById('globe').dataset.shaderError");
    check("__gl.getError()===__gl.NO_ERROR");
    js("window.__restoredPixel=null;requestAnimationFrame(()=>{const p=new Uint8Array(4);__gl.readPixels(Math.floor(__gl.drawingBufferWidth/2),Math.floor(__gl.drawingBufferHeight/2),1,1,__gl.RGBA,__gl.UNSIGNED_BYTE,p);window.__restoredPixel=Array.from(p)})");
    await("window.__restoredPixel?.[3]>200 && window.__restoredPixel.slice(0,3).reduce((a,b)=>a+b,0)>10");
   }
   // Reload with saved settings, then verify explicit reset and legacy migration.
   String labelName=js("(()=>{const label=[...document.querySelectorAll('.city-label:not([hidden])')].find(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<innerWidth&&r.top>=0&&r.bottom<innerHeight});if(!label)throw new Error('No full label touch target');label.id='qa-label-target';return label.children[0].textContent})()");
   tap("qa-label-target");
   await("document.getElementById('selected-name').textContent==="+labelName);
   Thread.sleep(1500); // Let Android's compositor present the restored WebGL/DOM frame.
   check("document.getElementById('load-status').hidden");
   capture(activity,"qa-recovery.png");
   js("window.__reloading=true;location.reload()");await("!window.__reloading && !!document.getElementById('load-status')?.hidden");
   check("document.getElementById('reaction-speed').value==='0.3' && !document.getElementById('keep-awake').checked");
   check("(document.getElementById('reaction-reset').click(),document.getElementById('reaction-speed').value==='1.15' && JSON.parse(localStorage.getItem('earthtime.reaction.v2')).source==='default')");
   js("window.__reloading=true;location.reload()");await("!window.__reloading && !!document.getElementById('load-status')?.hidden");
   check("document.getElementById('reaction-speed').value==='1.15'");
   js("localStorage.removeItem('earthtime.reaction.v2');localStorage.setItem('earthtime.reaction','0.55');window.__reloading=true;location.reload()");
   await("!window.__reloading && !!document.getElementById('load-status')?.hidden");
   check("document.getElementById('reaction-speed').value==='0.55' && !document.getElementById('reaction-reset').disabled");
   check("(document.getElementById('reaction-reset').click(),localStorage.getItem('earthtime.reaction')===null && document.getElementById('reaction-speed').value==='1.15')");
   capture(activity,"qa-closeup.png");
   android.util.Log.i("EarthTimeTest","finalMetrics="+js("JSON.stringify(document.getElementById('globe').dataset)"));
   result.putString("stream","PASS: repeated WebGL recovery, flight interruption, preference reload/reset/legacy preservation, drag stops auto-rotate, pinch preserves it, touch stop clears highlight, frame-synchronous labels, progressive preview, KTX2 compression, offline tiles/cache budget, worker terrain LOD, label+canvas pinch, foreign-pointer regression, offline/WebGL, 57 places/Ufa, live clock, touch/pinch with autorotate, stable viewport, fullscreen/back, reaction setting, daylight toolbar/default, native keep-awake default/toggle, non-overlapping labels\n");
   finish(Activity.RESULT_OK,result);
  } catch(Exception e) { result.putString("stream","FAIL: "+e.toString()+"\n");finish(Activity.RESULT_CANCELED,result); }
 }
}
