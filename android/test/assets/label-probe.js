// Diagnostic only: compare cards against marker matrices and vertex buffers
// actually submitted to WebGL, rather than just observing moving HTML targets.
window.startLabelProbe = () => {
  const host=document.getElementById("globe"),gl=host.querySelector("canvas").getContext("webgl2");
  const buttons=[...host.querySelectorAll(".city-label")];
  const originalClear=gl.clear,originalDraw=gl.drawElements;
  const state={frames:0,labelsChecked:0,maxAnchorError:0,maxTargetError:0,errors:[]};
  let dots=[];
  gl.clear=function(...args){dots=[];return originalClear.apply(this,args)};
  gl.drawElements=function(mode,count,type,offset){
    if(state.frames<40){
      try{
        const program=gl.getParameter(gl.CURRENT_PROGRAM);
        if(count===504){ // SphereGeometry(.006,12,8): the city's dot.
          const view=gl.getUniform(program,gl.getUniformLocation(program,"modelViewMatrix"));
          const p=gl.getUniform(program,gl.getUniformLocation(program,"projectionMatrix"));
          if(view&&p){
            const x=view[12],y=view[13],z=view[14],w=view[15];
            const clipX=p[0]*x+p[4]*y+p[8]*z+p[12]*w;
            const clipY=p[1]*x+p[5]*y+p[9]*z+p[13]*w;
            const clipW=p[3]*x+p[7]*y+p[11]*z+p[15]*w;
            dots.push([(clipX/clipW*.5+.5)*host.clientWidth,(-clipY/clipW*.5+.5)*host.clientHeight]);
          }
        }
        if(count===buttons.length*6){
          const attribute=gl.getAttribLocation(program,"position");
          const previous=gl.getParameter(gl.ARRAY_BUFFER_BINDING);
          const buffer=gl.getVertexAttrib(attribute,gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING);
          const vertices=new Float32Array(buttons.length*12);
          try{gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.getBufferSubData(gl.ARRAY_BUFFER,0,vertices)}
          finally{gl.bindBuffer(gl.ARRAY_BUFFER,previous)}
          const hostRect=host.getBoundingClientRect();
          buttons.forEach((button,i)=>{
            if(button.hidden)return;
            const left=(vertices[i*12]+1)*host.clientWidth/2;
            const top=(1-vertices[i*12+1])*host.clientHeight/2;
            const bottom=(1-vertices[i*12+7])*host.clientHeight/2;
            const anchor=[left-10,(top+bottom)/2];
            const nearest=Math.min(...dots.map(dot=>Math.hypot(dot[0]-anchor[0],dot[1]-anchor[1])));
            const rect=button.getBoundingClientRect();
            const target=Math.hypot(left-(rect.left-hostRect.left),top-(rect.top-hostRect.top));
            if(!Number.isFinite(nearest)||!Number.isFinite(target))state.errors.push("Non-finite card/marker coordinates");
            state.maxAnchorError=Math.max(state.maxAnchorError,nearest);
            state.maxTargetError=Math.max(state.maxTargetError,target);
            state.labelsChecked++;
          });
          state.frames++;
        }
      }catch(error){state.errors.push(String(error))}
    }
    return originalDraw.call(this,mode,count,type,offset);
  };
  window.finishLabelProbe=()=>{gl.clear=originalClear;gl.drawElements=originalDraw;return state};
  window.labelProbe=state;
};
