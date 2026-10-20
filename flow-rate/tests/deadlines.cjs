// Dependency-free regression checks against the actual application script.
// Run from the repository root: TZ=Australia/Adelaide node --test flow-rate/tests/deadlines.cjs
process.env.TZ='Australia/Adelaide';
const {test,beforeEach}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const script=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
let app,elements,now;
const RealDate=Date;
beforeEach(()=>{
 now=new RealDate('2026-10-21T04:00:00+10:30');
 class Clock extends RealDate{constructor(...args){super(...(args.length?args:[now.getTime()]))}}
 elements={};
 for(const [,id]of html.matchAll(/id="([^"]+)"/g))elements[id]={value:'',textContent:'',parentElement:{classList:{toggle(){}}}};
 app=vm.createContext({Date:Clock,document:{getElementById:id=>{assert.ok(elements[id],`Missing HTML element ${id}`);return elements[id]},addEventListener(){}},window:{addEventListener(){}}});
 vm.runInContext(script,app);
});
function fill(values){for(const[id,value]of Object.entries(values))elements[id].value=value;app.calculate()}
function text(id){return elements[id].textContent}
function pile(time='04:59',more={}){fill({a_total:'1',a_applied:'0',a_time:time,...more})}
test('04:59 to same-day 05:00 gives one minute and both simultaneous flow rates',()=>{
 pile();fill({b_total:'2',b_applied:'500',b_time:'04:59'});
 assert.equal(text('a_minutes'),'1 min');assert.equal(text('a_flow'),'1,000.00');assert.equal(text('b_flow'),'1,500.00');assert.equal(text('combined_flow'),'2,500.00');
});
test('05:00 blocks flow at deadline instead of adding 1440 minutes',()=>{
 pile('05:00');fill({b_total:'1',b_time:'04:59'});
 assert.equal(text('a_minutes'),'0 min');assert.match(text('a_warning'),/Deadline reached/);assert.equal(text('a_flow'),'—');assert.equal(text('combined_flow'),'—');
});
test('05:01 is overdue instead of adding 1439 minutes',()=>{
 pile('05:01');assert.equal(text('a_minutes'),'1 min overdue');assert.match(text('a_warning'),/Deadline passed/);assert.equal(text('a_flow'),'—');assert.equal(text('combined_flow'),'—');
});
test('overnight 23:00 to next-day 05:00 allows 360 minutes for both piles',()=>{
 app.setFinishDay(1);pile('23:00',{a_total:'10',a_applied:'1000'});fill({b_total:'5',b_applied:'500',b_time:'23:00'});
 assert.equal(text('a_minutes'),'360 min');assert.equal(text('a_flow'),'25.00');assert.equal(text('b_flow'),'12.50');assert.equal(text('combined_flow'),'37.50');assert.match(text('deadline_status'),/2026/);
});
test('explicit following-day finish permits full 1440 or 1439 minutes',()=>{
 pile('05:01');app.setFinishDay(1);assert.equal(text('a_minutes'),'1,439 min');assert.equal(text('a_flow'),'0.69');fill({a_time:'05:00'});assert.equal(text('a_minutes'),'1,440 min');
});
test('reading after midnight has its own date and deadline never rolls on recalculation',()=>{
 fill({finish_date:'2026-10-22'});pile('00:30',{a_date:'2026-10-22'});assert.equal(text('a_minutes'),'270 min');
 now=new RealDate('2026-10-22T05:01:00+10:30');app.calculate();assert.equal(elements.finish_date.value,'2026-10-22');assert.match(text('deadline_status'),/has passed/);
 app.setCurrentTime('a');assert.equal(text('a_flow'),'—');assert.equal(text('a_minutes'),'1 min overdue');
});
test('unused pile is ignored and zero remaining water displays zero',()=>{
 pile('04:00',{a_applied:'1000'});assert.equal(text('a_flow'),'0.00');assert.equal(text('combined_flow'),'0.00');fill({a_applied:'0'});assert.equal(text('combined_flow'),'16.67');
});
test('invalid active pile cannot silently contribute zero to combined flow',()=>{
 pile('04:00');fill({b_total:'2'});assert.equal(text('combined_flow'),'—');assert.match(text('combined_warning'),/Resolve/);
 fill({b_time:'04:00'});assert.equal(text('combined_flow'),'50.00');fill({b_applied:'2001'});assert.equal(text('b_flow'),'—');assert.equal(text('combined_flow'),'—');
});
test('missing/invalid fields suppress recommendations',()=>{
 for(const[id,value]of [['finish_date',''],['finish_time',''],['a_date',''],['a_time',''],['a_total',''],['a_total','-1'],['a_applied','-1'],['a_total','NaN'],['finish_time','25:00']]){
  app.resetAll();pile();fill({[id]:value});assert.equal(text('a_flow'),'—',id);assert.equal(text('combined_flow'),'—',id);
 }
});
test('year boundary, elapsed daylight-saving hours and invalid local dates',()=>{
 assert.equal(app.minutesToTarget('2026-12-31','23:00','2027-01-01','05:00'),360);
 assert.equal(app.minutesToTarget('2026-10-03','23:00','2026-10-04','05:00'),300);
 assert.equal(app.minutesToTarget('2027-04-03','23:00','2027-04-04','05:00'),420);
 assert.equal(app.minutesToTarget('2026-10-04','02:30','2026-10-04','05:00'),null);
 assert.equal(app.minutesToTarget('2026-02-30','04:00','2026-03-01','05:00'),null);
});
test('device-clock deadline status distinguishes upcoming, reached, passed',()=>{
 for(const[time,status]of [['04:59','Upcoming'],['05:00','reached'],['05:01','passed']]){
  now=new RealDate(`2026-10-21T${time}:00+10:30`);app.calculate();assert.match(text('deadline_status'),new RegExp(status));
 }
});
test('reset and date shortcuts restore explicit safe defaults',()=>{
 pile();fill({finish_time:'06:00'});app.setFinishDay(1);assert.equal(elements.finish_date.value,'2026-10-22');app.setFinishDay(0);assert.equal(elements.finish_date.value,'2026-10-21');
 app.resetAll();assert.equal(elements.finish_time.value,'05:00');assert.equal(text('combined_flow'),'—');assert.equal(text('a_warning'),'');
});
