import type {CityTime} from "./backend";

function canonicalZone(zone:string):string {
  try {return new Intl.DateTimeFormat("en",{timeZone:zone}).resolvedOptions().timeZone;}
  catch {return zone;}
}

export function initialCity(cities:readonly CityTime[],zone:string,offsetSeconds:number):string {
  const inhabited=cities.filter(city=>city.kind!=="reference");
  const canonical=canonicalZone(zone);
  return (inhabited.find(city=>canonicalZone(city.timezone)===canonical)
    ?? inhabited.find(city=>city.offsetSeconds===offsetSeconds)
    ?? inhabited.find(city=>city.id==="istanbul")
    ?? inhabited[0] ?? cities[0])?.id ?? "istanbul";
}
