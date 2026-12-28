// Only provider-specific scalar inputs enter these URLs.
import { ToolInputError } from '../staging/frontend/fast-tools.mjs';
const hud = 'https://services.arcgis.com/VTyQ9soqVukalItT/arcgis/rest/services/HUD_PDR_Small_Area_Fair_Market_Rents/FeatureServer/1/query';
const fema = 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query';
const nyc = 'https://data.cityofnewyork.us/resource/';
const census = 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress';

function required(text, pattern) {
  if (typeof text !== 'string' || !pattern.test(text)) throw new ToolInputError('Invalid research identifier.');
  return text;
}
function query(url, params, publisher, limitation, select) {
  const source = new URL(url);
  source.search = new URLSearchParams(params);
  return {source: source.href, publisher, limitation, select};
}
function records(data) {
  if (!Array.isArray(data)) throw new Error('Provider schema mismatch.');
  return data;
}
const attributes = data => records(data.features).map(row => row.attributes);
export function researchQuery(input) {
  switch (input.provider) {
    case 'federalregister':
      return query('https://www.federalregister.gov/api/v1/documents.json',{'conditions[term]':required(input.query,/^[^\r\n]{1,180}$/),per_page:3,order:'relevance'},
        'Federal Register','Federal notices and rulemaking discovery. Confirm current applicability with the issuing agency and the official publication.',
        data=>records(data.results).map(item=>({title:item.title,source:item.html_url,published:item.publication_date,documentNumber:item.document_number,type:item.type})));
    case 'library':
      return query('https://www.loc.gov/maps/',{fo:'json',q:required(input.query,/^[^\r\n]{1,180}$/),c:3,at:'results'},
        'Library of Congress Geography and Map Division','Historical map discovery. Check the item date and rights statement. Historical maps do not establish current boundaries or zoning.',
        data=>records(data.results).map(item=>({title:item.title,source:item.url,date:item.date??null})));
    case 'websearch':
      return query('https://en.wikipedia.org/w/api.php',{action:'query',format:'json',list:'search',srsearch:required(input.query,/^[^\r\n]{1,180}$/),srnamespace:0,srlimit:5,srprop:'timestamp'},'Wikipedia contributors','Discovery results from Wikipedia. Verify the cited revision and any underlying property claim.',data=>records(data.query.search).map(x=>({title:x.title,source:'https://en.wikipedia.org/?curid='+x.pageid,updated:x.timestamp})));
    case 'page':
      return query('https://en.wikipedia.org/w/api.php',{action:'query',format:'json',prop:'extracts|revisions|info',inprop:'url',rvprop:'ids|timestamp',redirects:1,exchars:1200,exintro:1,explaintext:1,titles:required(input.title,/^[^|:#\r\n]{1,140}$/)},'Wikipedia contributors','Introductory text from the referenced revision, CC BY-SA. An encyclopedia is not an appraisal or property record.',data=>Object.values(data.query.pages).filter(x=>x.pageid&&x.extract).map(x=>({text:x.extract.slice(0,1200),title:x.title,source:'https://en.wikipedia.org/w/index.php?oldid='+x.revisions[0].revid,updated:x.revisions[0].timestamp,license:'https://creativecommons.org/licenses/by-sa/4.0/'})));
    case 'hud': {
      const zip = required(input.zip, /^\d{5}$/);
      return query(hud, {where:"ID='"+zip+"'",outFields:'ID,FMR_NAME,SAFMR_0BR,SAFMR_1BR,SAFMR_2BR,SAFMR_3BR,SAFMR_4BR',returnGeometry:false,f:'json',resultRecordCount:10},
        'HUD Office of Policy Development and Research','Small Area Fair Market Rent program benchmark. Layer vintage must be checked before use. A ZIP benchmark is not a rent comparable.',attributes);
    }
    case 'fema': {
      const {lat,lon} = input;
      if (!Number.isFinite(lat)||Math.abs(lat)>90||!Number.isFinite(lon)||Math.abs(lon)>180) throw new ToolInputError('Supply latitude and longitude in degrees.');
      return query(fema,{geometry:[lon,lat].join(','),geometryType:'esriGeometryPoint',inSR:4326,spatialRel:'esriSpatialRelIntersects',outFields:'DFIRM_ID,FLD_ZONE,ZONE_SUBTY,SFHA_TF,SOURCE_CIT',returnGeometry:false,resultRecordCount:10,f:'json'},
        'FEMA National Flood Hazard Layer','Map intersection at a supplied point. Coverage varies. An empty result does not establish low risk. Confirm against effective maps and local determinations.',attributes);
    }
    case 'census':
      return query(census,{address:required(input.address,/^[^\r\n]{5,180}$/),benchmark:'Public_AR_Current',format:'json'},
        'US Census Bureau Geocoder','Street-range geocoding can interpolate coordinates. A match does not verify parcel boundaries or occupancy.',data=>records(data.result.addressMatches).map(({matchedAddress,coordinates})=>({matchedAddress,coordinates})));
    case 'zoning':
    case 'permits': {
      const bbl=required(input.bbl,/^[1-5]\d{9}$/);
      const zoning=input.provider==='zoning';
      return query(nyc+(zoning?'64uk-42ks':'ipu4-2q9a')+'.json',{
        bbl,'$select':zoning?'bbl,address,zonedist1,zonedist2,landuse,yearbuilt,version':'bbl,job__,permit_type,permit_status,issuance_date',
        '$order':zoning?'bbl':'issuance_date DESC,job__', '$limit':25},
        zoning?'NYC Department of City Planning PLUTO':'NYC Department of Buildings',
        zoning?'Tax lot designation from PLUTO. Overlays and special districts may apply. Confirm permitted use with City Planning.':'Up to 25 latest records in the legacy issuance dataset. DOB NOW and other records may be required. Absence is inconclusive.', records);
    }
    default: throw new ToolInputError('Unknown research provider.');
  }
}
export async function retrieve(spec, fetcher=(url, options)=>globalThis.fetch(url, options)) {
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),12000);
  try {
    const response=await fetcher(spec.source,{redirect:'manual',signal:controller.signal,headers:{Accept:'application/json','User-Agent':'BRRRR-Academy/2.0 (https://brrrr-community-stage.gilmer-research-dev.workers.dev)'}});
    if(!response.ok||!response.body) throw Object.assign(new Error('Public source unavailable.'),{retryAfter:response.headers.get('Retry-After'),status:response.status});
    const reader=response.body.getReader(), decoder=new TextDecoder();
    let raw='', size=0;
    for(;;) {
      const {done,value}=await reader.read(); if(done)break;
      size+=value.byteLength;
      if(size>262144){await reader.cancel();throw new Error('Provider response too large.');}
      raw+=decoder.decode(value,{stream:true});
    }
    const data=JSON.parse(raw+decoder.decode());
    if(data?.error || data?.exceededTransferLimit) throw new Error('Provider returned incomplete data.');
    const facts=spec.select(data);
    return {facts,source:spec.source,publisher:spec.publisher,retrievedAt:new Date().toISOString(),limitation:spec.limitation};
  } finally { clearTimeout(timer); }
}
