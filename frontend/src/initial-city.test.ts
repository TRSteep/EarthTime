import {test} from "node:test";
import assert from "node:assert/strict";
import {initialCity} from "./initial-city.ts";
import type {CityTime} from "./backend";

const cities=[
  {id:"almaty",timezone:"Asia/Almaty",offsetSeconds:18000},
  {id:"ufa",timezone:"Asia/Yekaterinburg",offsetSeconds:18000},
  {id:"moscow",timezone:"Europe/Moscow",offsetSeconds:10800},
  {id:"kathmandu",timezone:"Asia/Kathmandu",offsetSeconds:20700},
  {id:"ulaanbaatar",timezone:"Asia/Ulaanbaatar",offsetSeconds:28800},
] as CityTime[];
test("phone zone wins over another city with the same UTC offset",()=>{
  assert.equal(initialCity(cities,"Asia/Yekaterinburg",18000),"ufa");
  assert.equal(initialCity(cities,"Europe/Moscow",10800),"moscow");
});
test("timezone aliases and fractional offsets are supported",()=>{
  assert.equal(initialCity(cities,"Asia/Ulan_Bator",28800),"ulaanbaatar");
  assert.equal(initialCity(cities,"Asia/Katmandu",20700),"kathmandu");
});
test("a missing phone zone uses a city at the same current UTC offset",()=>{
  assert.equal(initialCity(cities,"Asia/Tashkent",18000),"almaty");
  assert.equal(initialCity(cities,"unavailable",20700),"kathmandu");
});
