'use strict';
const sampleRecords = {
 guides: ['A','B'].map(venue=>({id:'Map-'+venue,venue,route:'E',from:'2027-01-01',to:'2027-02-28',equipment:'ramp'})),
 notices:[{id:'Works-04',venue:'A',route:'E',from:'2027-01-16',to:'2027-01-17',state:'closed'}]
};
function makeRecords(sample){
 const data=structuredClone(sampleRecords),n=data.notices[0];
 if(sample==='two')data.notices.push({...n,from:'2027-01-18',to:'2027-01-19',id:'Works-06'});
 else if(sample==='clash')data.notices.push({...n,state:'open',id:'Update-05'});
 else if(sample==='absent')n.from=n.to=null;
 else if(sample!=='normal')throw Error('Please select one of the four scenarios.');
 return data;
}
if(typeof module!=='undefined')module.exports={makeRecords};
