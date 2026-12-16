import {randomInt} from 'node:crypto';

/**
 * Entropy for puzzle generation. A language model given the same prompt returns nearly the same story, so the
 * server picks several REQUIRED ingredients at random (setting x role x twist x nouns x a name pool) and the
 * designer prompt demands them. Recent titles and names are remembered process-wide (and per room) and are
 * both listed in the prompt as "avoid" and enforced by the draft checkers.
 */

const words = (text:string):string[] => text.trim().split(/\s*\|\s*/).filter(Boolean);

export const SETTINGS = words(`a lighthouse on a storm coast | a floating night market | a deep-sea research station | a mountain monastery | a desert caravan inn | a clockmaker's street
| a film studio back lot | an orbital greenhouse | a Victorian observatory | a harbour fish auction | a cliffside vineyard | a night-train sleeper carriage | a snowed-in ski lodge
| a medieval guild hall | a jungle research camp | a tea plantation in the hills | a submarine on patrol | a riverside puppet theatre | a roller-disco on opening night
| a lunar mining colony | an old-town bakery row | an arctic weather outpost | a village cheese fair | a ghost-town saloon | a castle kitchen before a banquet
| an island ferry terminal | a monsoon-season spice bazaar | a library after closing time | a vintage-car rally pit lane | a hot-air balloon festival | a candlelit chess cafe
| a bamboo-forest retreat | a dockside shipyard | an underground map archive | a seaside pier arcade | a salt-flat racing camp | a glassblowers' workshop | a rooftop beehive co-op
| a robot repair shop | a polar icebreaker | a volcano-side hot spring | a courtroom on a rainy Monday | a hospital pharmacy night shift | an airship dock | a coral-reef dive school
| a mountain-top radio station | a lantern festival street | a quiet monastery brewery | a time-travel customs office | a circus winter quarters | a saffron harvest village`);

export const ROLES = words(`the keepers | the apprentices | the couriers | the inspectors | the cooks | the pilots | the archivists | the gardeners | the mechanics | the cartographers
| the jugglers | the translators | the beekeepers | the surveyors | the bell-ringers | the pastry chefs | the night guards | the glassblowers | the botanists | the sailors
| the diplomats | the clockmakers | the stagehands | the librarians | the brewers | the weavers | the radio operators | the magicians | the tailors | the fishmongers
| the astronomers | the blacksmiths | the lamplighters | the lifeguards | the potters | the conductors | the shepherds | the tinkerers | the street-painters | the auditors | the tour guides | the stonemasons`);

export const TWISTS = words(`a missing key | a prank gone wrong | a surprise inspection | a power cut at midnight | a rival's sabotage | an unexpected royal visitor | a festival that starts at dawn
| a locked cabinet nobody can open | a mix-up in the labels | a contest with a secret prize | a storm that cancels everything | a forged signature | an anonymous tip-off | a lost ledger
| a broken clock that cannot be trusted | a birthday nobody remembers | a parcel delivered to the wrong person | a rumour that spreads too fast | a last-minute schedule change
| a promise made on a bet | a mysterious new arrival | a competition between old friends | a recipe that was stolen | a map with one wrong mark | a mislaid trophy
| a whispered secret | a delayed shipment | a rehearsal that goes sideways | an inheritance puzzle | a game nobody wrote the rules for | a witness who contradicts herself`);

export const AXIS_NOUNS = words(`house | booth | tower | seat | stall | berth | cabin | locker | shelf | bench | desk | gate | dock | lane | pier | hut | tent | room | cell | pew
| cart | window | slot | rung | peg | hook | plot | pod | bay | stage | wagon | kiosk | crate | alcove | turret | porch | table | step | mast | niche`);

export const NOUNS = words(`anchor | acorn | abacus | amber | anvil | apricot | arrow | atlas | badger | bagpipe | balloon | banjo | barrel | basil | beacon | biscuit | blanket | boomerang | bridge | brooch
| bucket | buttons | cabbage | cactus | candle | canoe | caramel | carpet | cauldron | chalk | cheese | chimney | cinnamon | clarinet | clover | coconut | compass | copper | cork | crayon
| crown | cuckoo | cushion | cymbal | daisy | dagger | dice | dolphin | domino | dragonfly | drum | easel | eclipse | emerald | envelope | falcon | feather | fennel | ferry | fiddle
| firefly | flagpole | flute | fossil | fountain | fox | garlic | gazebo | ginger | glacier | goblet | gondola | grape | guitar | hammock | harbour | harp | hazelnut | helmet | heron
| honey | horseshoe | hourglass | igloo | inkwell | ivory | jackal | jade | jam | jigsaw | juniper | kettle | kite | knapsack | ladder | lantern | lavender | lemon | lizard | locket
| lute | magnet | mango | maple | marble | marmalade | mask | meadow | medal | mirror | mitten | moat | monocle | moss | mushroom | nectar | needle | nutmeg | oar | olive
| onion | orchid | otter | paddle | pancake | parasol | parchment | peacock | pebble | pendulum | pepper | piano | pigeon | pillow | pinecone | plum | pomegranate | postcard | pretzel | pumpkin
| puzzle | quill | quilt | rabbit | radish | raven | ribbon | rooster | rope | saddle | saffron | sandal | satchel | scarf | scissors | seashell | sextant | sparrow | spoon | squirrel
| stamp | sundial | sunflower | tambourine | tapestry | teapot | telescope | thimble | thistle | thunder | ticket | toffee | tortoise | trombone | trumpet | tulip | turnip | umbrella | unicorn | vase
| velvet | violin | walnut | wasp | waffle | walrus | whistle | willow | windmill | wombat | yarn | yoghurt | zebra | zeppelin | zither | abbey | acrobat | alpaca | ambulance | aquarium
| avocado | bakery | bamboo | barnacle | beetle | birdbath | blizzard | bonfire | bookmark | brewery | buffalo | butterfly | cannon | carousel | castle | caviar | cherry | chestnut | cobweb | comet
| cranberry | croissant | cucumber | cupboard | dandelion | diary | doorbell | dumpling | eagle | eggplant | elevator | fireplace | flamingo | forge | gargoyle | gingerbread | giraffe | gramophone | greenhouse | hedgehog
| hyacinth | iceberg | jellyfish | kaleidoscope | kangaroo | kiln | lagoon | lighthouse | llama | lobster | mandolin | marzipan | megaphone | meteor | microscope | moonbeam | mulberry | nightingale | oasis | octopus
| orchard | paintbrush | pagoda | panda | papaya | parrot | pastry | pelican | penguin | pineapple | platypus | porcupine | pudding | quartz | raccoon | raspberry | rhubarb | rickshaw | sailboat | sardine
| scarecrow | scooter | seahorse | shipwreck | skateboard | snowflake | sofa | spaghetti | spinach | submarine | sunrise | tangerine | tapioca | teacup | tiger | toboggan | tractor | treasure | trampoline | typewriter`);

/** Name pools from many cultures. Short, easy to read, and distinct within each pool. */
export const NAME_POOLS:Record<string,string[]> = {
  'Yoruba and Igbo':['Ade','Bisi','Chidi','Dayo','Emeka','Funmi','Ifeoma','Kemi','Obi','Sade','Tunde','Zainab'],
  'Japanese':['Aiko','Daichi','Emi','Haruto','Kaito','Mei','Naoki','Rin','Sora','Takumi','Yuki','Hana'],
  'Hindi and Tamil':['Aarav','Bhavna','Chitra','Dev','Esha','Farhan','Isha','Kabir','Lakshmi','Meera','Nikhil','Priya'],
  'Spanish and Latin American':['Alma','Bruno','Carmen','Diego','Elena','Fabio','Gael','Inés','Joaquín','Lucía','Mateo','Rocío'],
  'Arabic':['Amal','Bilal','Dalia','Faris','Hana','Idris','Jamal','Laila','Mariam','Nour','Omar','Samira'],
  'Scandinavian':['Astrid','Bjorn','Freya','Gunnar','Ingrid','Leif','Maja','Nils','Olaf','Sigrid','Tove','Ulf'],
  'Korean':['Ara','Dae','Eun','Haneul','Jin','Kyung','Minho','Nari','Seo','Taeyang','Yuna','Joon'],
  'Swahili':['Amani','Baraka','Chausiku','Dalila','Eshe','Jabari','Kesi','Makena','Neema','Rafiki','Tumaini','Zuri'],
  'Slavic':['Anya','Bogdan','Dasha','Emil','Galina','Ivo','Katya','Lev','Mila','Nikita','Oleg','Vera'],
  'Greek and Italian':['Alessia','Bruna','Costa','Dario','Elio','Fiora','Giulia','Ilias','Luca','Marta','Nikos','Sofia'],
  'Celtic and Welsh':['Aoife','Brynn','Ciaran','Dylan','Eilidh','Fionn','Gwen','Hamish','Isla','Niamh','Rhys','Tegan'],
  'Turkish and Persian':['Arman','Bahar','Cyrus','Deniz','Elif','Farid','Golnar','Kaan','Leyla','Mehmet','Roxana','Selin'],
  'Vietnamese and Thai':['An','Bao','Chai','Dao','Hoa','Khanh','Lan','Mali','Nok','Pim','Quang','Tuan'],
  'Hebrew and Ethiopian':['Abeba','Dawit','Eden','Gil','Hanna','Idan','Liora','Meron','Noam','Selam','Tamar','Yonas'],
  'Indigenous American and Hawaiian':['Aponi','Chenoa','Dakota','Hiawa','Kai','Leilani','Mika','Nalani','Onawa','Takoda','Wanda','Koa'],
  'Dutch and German':['Anke','Bram','Clara','Dirk','Elke','Frans','Greta','Hans','Jorien','Klaus','Lotte','Sven'],
};

const pick = <T>(items:readonly T[]):T => items[randomInt(items.length)]!;
function sample<T>(items:readonly T[],count:number):T[] {
  const pool = [...items], out:T[] = [];
  while (out.length < count && pool.length) out.push(pool.splice(randomInt(pool.length),1)[0]!);
  return out;
}

export type Ingredients = {
  setting:string;role:string;twist:string;axisNouns:string[];nouns:string[];poolName:string;names:string[];
};

/** A fresh random combination: 40+ settings x 40 roles x 30 twists x 40 axis nouns x 300+ nouns x 16 name pools. */
export function drawIngredients(nounCount = 6,nameCount = 8):Ingredients {
  const poolName = pick(Object.keys(NAME_POOLS));
  return {
    setting:pick(SETTINGS),role:pick(ROLES),twist:pick(TWISTS),axisNouns:sample(AXIS_NOUNS,4),
    nouns:sample(NOUNS,nounCount),poolName,names:sample(NAME_POOLS[poolName]!,nameCount),
  };
}

export type Avoid = {titles:readonly string[];values:readonly string[]};

export function ingredientBlock(ing:Ingredients,avoid?:Avoid):string {
  const lines = [
    `REQUIRED ingredients (the server chose them at random; do not swap them for your usual favourites):`,
    `- Setting: ${ing.setting}. Cast: ${ing.role}. Complication: ${ing.twist}.`,
    `- Use first names from this pool (${ing.poolName}) for any people: ${ing.names.join(', ')}.`,
    `- The story and categories must feature at least three of these nouns: ${ing.nouns.join(', ')}.`,
    `- The row noun (axis) must be one of: ${ing.axisNouns.join(', ')}.`,
  ];
  if (avoid?.titles.length) lines.push(`- Do NOT reuse or closely echo these recent titles: ${avoid.titles.slice(-20).map(t => `"${t}"`).join('; ')}.`);
  if (avoid?.values.length) lines.push(`- Do NOT reuse these recently used names and values: ${avoid.values.slice(-60).join(', ')}.`);
  return lines.join('\n');
}

/** Bounded process-wide memory of the last published puzzles' titles and value names. */
export class RecentMemory {
  readonly #entries:{title:string;values:string[]}[] = [];
  readonly #limit:number;
  constructor(limit = 40) {this.#limit = limit;}
  remember(title:string,values:readonly string[]):void {
    this.#entries.push({title:title.trim().toLowerCase(),values:values.map(v => v.trim().toLowerCase())});
    while (this.#entries.length > this.#limit) this.#entries.shift();
  }
  get titles():string[] {return this.#entries.map(e => e.title);}
  get values():string[] {return [...new Set(this.#entries.flatMap(e => e.values))];}
  get size():number {return this.#entries.length;}
  clear():void {this.#entries.length = 0;}
}

/** The shared process-wide memory; rooms keep their own on top of it. */
export const processRecent = new RecentMemory(40);

export function avoidFrom(...memories:RecentMemory[]):Avoid {
  return {titles:[...new Set(memories.flatMap(m => m.titles))],values:[...new Set(memories.flatMap(m => m.values))]};
}

/** Findings for a draft that repeats recent material, or undefined when it is fresh. */
export function recentFindings(title:string,values:readonly string[],avoid?:Avoid,maxRepeatedValues = 2):string|undefined {
  if (!avoid) return undefined;
  const norm = (s:string) => s.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  const titles = new Set(avoid.titles.map(norm));
  if (titles.has(norm(title))) return `The title "${title}" was used recently. Invent a different title and setting.`;
  const recent = new Set(avoid.values.map(norm));
  const repeated = [...new Set(values.map(v => v.trim()))].filter(v => recent.has(norm(v)));
  if (repeated.length > maxRepeatedValues) return `These names and values were used in recent puzzles: ${repeated.slice(0,8).join(', ')}. Use fresh ones from the required pools (at most ${maxRepeatedValues} may repeat).`;
  return undefined;
}

/** Shuffle bag: every index once in random order, never the same index twice in a row across refills. */
export class ShuffleBag {
  #bag:number[] = [];
  #last = -1;
  readonly #size:number;
  readonly #sequential:boolean;
  #cursor = 0;
  /** `sequential` serves 0,1,2,... for deterministic end-to-end tests (UNDERLOCK_FIXED_PRACTICE=1). */
  constructor(size:number,sequential = false) {this.#size = size;this.#sequential = sequential;}
  next():number {
    if (this.#size <= 1) return 0;
    if (this.#sequential) return this.#cursor++ % this.#size;
    if (!this.#bag.length) {
      const order = Array.from({length:this.#size},(_,i) => i);
      for (let i = order.length - 1;i > 0;i--) {const j = randomInt(i + 1);[order[i],order[j]] = [order[j]!,order[i]!];}
      // Never start a new round with the item that ended the previous one.
      if (order[order.length - 1] === this.#last) {[order[order.length - 1],order[0]] = [order[0]!,order[order.length - 1]!];}
      this.#bag = order;
    }
    this.#last = this.#bag.pop()!;
    return this.#last;
  }
}
