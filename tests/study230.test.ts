import {it,expect} from 'vitest'
import report from '../src/suite/study230.json'
import examples from '../src/suite/extra230.json'
it('counts rules, keeps confirmation period out, aligns validation folds',()=>{
 expect(report.map(x=>x.results.length)).toEqual([30,6])
 for(const g of report){
 expect(g.curve.length).toBe(g.portfolio.n)
 expect(g.folds.reduce((n,f)=>n+f.n,0)).toBe(g.portfolio.n)
 expect(g.curve.at(-1)).toBeCloseTo(g.portfolio.total)
 g.folds.forEach((f,i)=>{
 expect(f.training<f.validation&&f.validation<f.start&&f.start<=f.end&&f.end<'2027').toBe(true)
 if(i)expect(f.start>g.folds[i-1].end).toBe(true)
 })
 }
})
it('cash, risk caps and net contributions reconcile',()=>{
 for(const g of report)for(const f of g.folds){
 expect(f.contributions.length).toBeLessThanOrEqual(4)
 expect(f.cash).toBeGreaterThanOrEqual(-1e-10)
 expect(f.contributions.reduce((n,v)=>n+v.weight,f.cash)).toBeCloseTo(1)
 for(const v of f.contributions){
 expect(v.train>0&&v.valid>0&&v.weight>0&&v.weight<=.35).toBe(true)
 }
 expect(f.contributions.reduce((n,v)=>n+v.net,0)).toBeCloseTo(f.avg*f.n)
 expect(f.contributions.reduce((n,v)=>n+v.stress,0)).toBeCloseTo(f.stress*f.n)
 }
})
it('selection direction and validation veto',()=>{
 for(const f of report[0].folds){
 if(!('ic' in f)||!f.ic||!f.model)throw Error()
 expect(f.ic.length).toBe(12)
 expect(f.ic.filter(x=>x.sign).length).toBeLessThanOrEqual(4)
 for(const v of f.ic)if(v.sign)expect(v.sign*v.train).toBeGreaterThanOrEqual(.03)
 if(f.model.validation<=0)expect(f.model.active).toBe(0)
 }
})
it('pressure net never exceeds base net',()=>{
 expect(examples.length).toBe(12)
 for(const x of examples)expect(x.stress).toBeLessThanOrEqual(x.net)
 for(const g of report)for(const x of g.results)expect(x.stress).toBeLessThanOrEqual(x.avg)
})
