package org.trsteep.earthtime.test;
import android.app.*;
import android.os.*;
import android.content.*;
import android.webkit.WebView;
import android.view.*;
import java.util.concurrent.*;

public class Smoke extends Instrumentation {
 private WebView web;
 @Override public void onCreate(Bundle args) { super.onCreate(args); start(); }
 private String js(String code) throws Exception {
  CountDownLatch latch=new CountDownLatch(1); String[] value={null};
  runOnMainSync(() -> web.evaluateJavascript(code, result -> {value[0]=result; latch.countDown();}));
  if (!latch.await(15,TimeUnit.SECONDS)) throw new Exception("JavaScript timeout");
  return value[0];
 }
 private void check(String code) throws Exception { if (!"true".equals(js(code))) throw new Exception("Failed: "+code+" => "+js(code)); }
 private void multi(long down, int action, float distance, int count) {
  MotionEvent.PointerProperties[] props=new MotionEvent.PointerProperties[count];
  MotionEvent.PointerCoords[] coords=new MotionEvent.PointerCoords[count];
  for(int i=0;i<count;i++) {
   props[i]=new MotionEvent.PointerProperties(); props[i].id=i; props[i].toolType=MotionEvent.TOOL_TYPE_FINGER;
   coords[i]=new MotionEvent.PointerCoords(); coords[i].x=web.getWidth()*.5f+(i==0?-distance:distance); coords[i].y=web.getHeight()*.35f; coords[i].pressure=1; coords[i].size=1;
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
   check("document.documentElement.classList.contains('phone')");
   check("document.documentElement.scrollWidth<=innerWidth");
   check("document.querySelector('canvas').width>0");
   check("[...document.querySelectorAll('.phone-nav button')].every(b=>b.getBoundingClientRect().height>=48)");
   // Real touch input through Android's input dispatcher, rather than DOM events.
   int width=web.getWidth(), height=web.getHeight();
   long down=SystemClock.uptimeMillis();
   sendPointerSync(MotionEvent.obtain(down,down,MotionEvent.ACTION_DOWN,width*.5f,height*.35f,0));
   for(int i=1;i<=12;i++) {
    sendPointerSync(MotionEvent.obtain(down,SystemClock.uptimeMillis(),MotionEvent.ACTION_MOVE,width*(.5f+.02f*i),height*.35f,0)); Thread.sleep(16);
   }
   sendPointerSync(MotionEvent.obtain(down,SystemClock.uptimeMillis(),MotionEvent.ACTION_UP,width*.74f,height*.35f,0));
   down=SystemClock.uptimeMillis();
   multi(down,MotionEvent.ACTION_DOWN,width*.1f,1);
   multi(down,MotionEvent.ACTION_POINTER_DOWN | (1<<MotionEvent.ACTION_POINTER_INDEX_SHIFT),width*.1f,2);
   for(int i=1;i<=12;i++) { multi(down,MotionEvent.ACTION_MOVE,width*(.1f+.008f*i),2);Thread.sleep(16); }
   multi(down,MotionEvent.ACTION_POINTER_UP | (1<<MotionEvent.ACTION_POINTER_INDEX_SHIFT),width*.196f,2);
   multi(down,MotionEvent.ACTION_UP,width*.196f,1);
   check("document.querySelectorAll('.city-row').length===56");
   String before=js("document.getElementById('utc-time').textContent"); Thread.sleep(2100);
   if(before.equals(js("document.getElementById('utc-time').textContent"))) throw new Exception("Clock stopped");
   check("(document.querySelector('[data-panel=cities]').click(),document.documentElement.dataset.panel==='cities')");
   check("(document.querySelector('.city-row').click(),document.documentElement.dataset.panel==='globe')");
   check("(document.querySelector('[data-panel=settings]').click(),document.documentElement.dataset.panel==='settings')");
   check("(document.getElementById('sunlight').click(),!document.getElementById('solar-options').hidden)");
   check("(document.getElementById('terrain-bathymetry').click(),document.getElementById('terrain-bathymetry').checked)");
   check("!document.getElementById('terrain-detail').disabled");
   sendKeyDownUpSync(KeyEvent.KEYCODE_BACK); Thread.sleep(700);
   check("document.documentElement.dataset.panel==='globe'");
   check("document.getElementById('clock-error').hidden");
   result.putString("stream","PASS: offline assets, WebGL, phone layout, 56 places, live clock, city selection, navigation, sunlight, bathymetry, back\n");
   finish(Activity.RESULT_OK,result);
  } catch(Exception e) { result.putString("stream","FAIL: "+e.toString()+"\n");finish(Activity.RESULT_CANCELED,result); }
 }
}
