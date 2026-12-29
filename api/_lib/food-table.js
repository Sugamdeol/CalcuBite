// Approximate cooked portions per 100 g: kcal, protein, carbohydrate, fat (g).
const foods = `
samosa|samosas|समोसा 252 5 31 12
roti|chapati|phulka|रोटी|chapatti 297 10 55 5
paratha|parantha|पराठा 320 8 45 12
aloo paratha 245 6 37 8
dal|daal|lentils|दाल 115 7 17 2
dal makhani 163 6 19 7
sabzi|sabji|mixed vegetables|सब्जी 100 3 12 4
rice|chawal|चावल|bhaat 130 2.7 28 0.3
biryani|biriyani 185 7 23 7
dosa|dosai|डोसा 168 4 29 4
masala dosa 185 4 31 5
idli|idly|इडली 145 5 29 1
poha|flattened rice 160 3 26 5
upma|uppuma 135 4 21 4
chai|tea|चाय 50 1 8 1.5
paneer|cottage cheese|पनीर 265 18 2 20
chole|chana masala|chickpeas|छोले 158 7 22 5
rajma|kidney beans 137 7 20 3
aloo|potato|potatoes|आलू 90 2 20 0.2
pakora|pakoda|bhajiya 290 7 34 14
jalebi 400 3 72 11
gulab jamun 325 5 52 11
lassi 86 3 13 2.5
curd|dahi|yogurt|दही 61 3.5 5 3
egg|eggs|anda|अंडा 155 13 1 11
chicken curry|murgh curry 175 16 5 10
fish|machli 145 21 0 7
bread|toast 265 9 49 3
maggi|instant noodles 145 3 20 6
momos|momo|dumplings 175 7 26 5
chowmein|chow mein|noodles 185 5 30 5
pav bhaji 195 5 27 7
vada pav|wada pav 280 7 41 10
dhokla|khaman 165 6 26 4
khichdi|khichri 125 4 21 3
pulao|pilaf|pulav 165 4 27 4.5
naan 310 9 51 8
butter chicken|murgh makhani 215 15 7 14
palak paneer 170 8 7 12
sambar|sambhar 65 3 10 1.5
rasam 32 1 5 1
uttapam|uthappam 170 5 28 4
thepla 290 9 43 9
besan chilla|besan cheela 180 9 22 6
sprouts|sprouted moong 65 5 10 0.5
banana|kela|केला 89 1 23 0.3
apple|seb|सेब 52 0.3 14 0.2
milk|doodh|दूध 62 3 5 3.4
coffee 48 1 8 1.3
biscuit|cookies|cookie 470 7 68 19
namkeen|bhujia 530 12 48 32
mithai|sweet|sweets|मिठाई 390 6 58 15
raita 75 4 7 3
papad|papadum 370 20 55 8
pickle|achar 180 2 12 14
salad|kachumber 30 1 6 0.2
puri|poori 330 7 44 14
bhatura|bhature 315 8 46 11
kadhi 90 3 9 4.5
aloo gobi 110 3 14 5
bhindi|okra 105 3 10 6
paneer butter masala|shahi paneer 238 10 9 18
chicken|murgh 170 28 0 6
tandoori chicken 190 26 3 8
chutney 135 3 13 8
medu vada|vada 255 8 32 11
kheer|payasam 145 4 23 4
halwa 315 5 46 12
ladoo|laddu 440 7 60 19
omelette|omelet 190 12 2 15
ghee 900 0 0 100
butter 717 1 0 81
`.trim().split('\n').flatMap(line=>{
  const fields=line.split(' ');
  const macros=fields.splice(-4).map(Number);
  return fields.join(' ').split('|').map(alias=>({alias,macros}));
}).sort((a,b)=>b.alias.length-a.alias.length);

function analyze(items) {
  if(!Array.isArray(items) || items.length>12) throw Error('Invalid items');
  if(!items.length) return {notFood:true};
  const totals=[0,0,0,0];
  const portions=items.map(({name,grams,confidence})=>{
    if(typeof name!=='string'||name.length>64||!/^[-\p{L}\p{M}\d (),.'&]+$/u.test(name)
      ||!name.trim()||!Number.isFinite(grams)||grams<=0||grams>5000
      ||!Number.isFinite(confidence)||confidence<0||confidence>1) throw Error('Invalid portion');
    const words=' '+name.toLowerCase().replace(/[^\p{L}\p{M}]+/gu,' ').trim()+' ';
    const match=foods.find(({alias})=>words.includes(' '+alias+' ')||words.includes(' '+alias+'s '));
    (match?.macros||[180,6,24,6.7]).forEach((v,i)=>totals[i]+=v*grams/100);
    return {name,grams,confidence,estimated:!match};
  });
  const [k,p,c,f]=totals;
  const energy=4*p+4*c+9*f;
  const grams=v=>Number(v.toFixed(1))+' g';
  const estimated=portions.some(x=>x.estimated);
  return {items:portions,estimated,confidence:Math.min(...portions.map(x=>x.confidence)),
    foodIdentification:{mainItems:portions.map(x=>x.name+' ('+x.grams+' g'+(x.estimated?', generic estimate':'')+')'),ingredients:[]},
    nutritionEstimate:{calories:Math.round(k)+' kcal',protein:grams(p),carbs:grams(c),fat:grams(f),
      macroRatio:{protein:Math.round(400*p/energy),carbs:Math.round(400*c/energy),fat:Math.round(900*f/energy)}}};
}
module.exports={analyze};
