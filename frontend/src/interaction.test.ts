import {test} from "node:test";
import assert from "node:assert/strict";
import {rotationSpeed} from "./interaction.ts";

test("close views slow rotation smoothly; the far view retains the user's setting",()=>{
  assert.equal(rotationSpeed(.55,10,10),.55);
  assert.ok(rotationSpeed(.55,1.65,10)<.055);
  let previous=0;
  for(let distance=1.65;distance<=10;distance+=.05){
    const speed=rotationSpeed(.55,distance,10);
    assert.ok(speed>=previous && speed>0 && speed<=.55);
    previous=speed;
  }
  assert.equal(rotationSpeed(1.1,4,10),2*rotationSpeed(.55,4,10));
});
