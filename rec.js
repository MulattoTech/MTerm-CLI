const fs=require('fs'),cp=require('child_process');
const [id,ids]=[process.argv[2],JSON.parse(process.argv[3])];
const base=cp.execSync('git rev-parse origin/main').toString().trim();
fs.writeFileSync(`docs/ai/changes/${id}.json`,JSON.stringify({change_id:id,provider:'Anthropic',model:'claude-sonnet-5-6',provenance:'Self-reported.',updated_at:new Date().toISOString().slice(0,19)+'Z',base_sha:base,issues:[],requirements:ids,
files:[`docs/ai/changes/${id}.json`,'docs/roadmap/review.json','docs/HANDOFF.md'],
decisions:['Owner asked for the saved source-only conversation retention work to be brought into main.','It stays unwired: no CLI command, MCP tool or package entry enables it.','The later polling and argument-summary commit was reverted.'],
tests:[{command:'node --test tests/conversation-retention*.test.mjs',result:'Windows local: 269 of 273 passed; 4 failures from this shell and Node file name. Hosted checks decide.'},{command:'hosted checks',result:'NOT_RUN at the time of this record.'}],
roadmap_updates:ids.map(i=>({id:i,stage_change:false,reason:'Source integration only; no acceptance uplift.'})),
limitations:['Not independently proven against a live browser or installed host.'],next_unverified_action:'Hosted checks and review.'},null,2)+'\n');
