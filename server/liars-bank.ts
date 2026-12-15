import type {LiarsPuzzle} from './liars.ts';

/** Handcrafted offline truth-teller/liar riddles. tests/liars.test.ts proves each has exactly one solution. */
export const liarsBank:readonly {difficulty:'hard'|'expert';puzzle:LiarsPuzzle}[] = [
  {difficulty:'hard',puzzle:{
    title:'The Mirror Isle',
    story:'On the Mirror Isle every islander is either a Knight, who always tells the truth, or a Knave, who always lies. Four islanders greet you at the dock, and each has something to say about the others.',
    truthLabel:'Knight',lieLabel:'Knave',
    people:['Ana','Ben','Cy','Dee'],
    solution:[true,false,false,true],
    statements:[
      {speaker:'Ana',text:'Ben and Cy are both Knaves.',rule:{t:'allOf',names:['Ben','Cy'],kind:'lie'}},
      {speaker:'Ben',text:'Cy is a Knight.',rule:{t:'is',target:'Cy',kind:'truth'}},
      {speaker:'Cy',text:'Dee is a Knave.',rule:{t:'is',target:'Dee',kind:'lie'}},
      {speaker:'Dee',text:'At least two of us are Knaves.',rule:{t:'count',op:'atLeast',n:2,kind:'lie'}},
    ],
  }},
  {difficulty:'hard',puzzle:{
    title:'The Lantern Market',
    story:'At the midnight Lantern Market, every stallholder is either an Oracle, who only speaks truth, or a Trickster, who only speaks lies. Four of them call out to you at once.',
    truthLabel:'Oracle',lieLabel:'Trickster',
    people:['Eli','Fay','Gus','Hal'],
    solution:[true,false,true,false],
    statements:[
      {speaker:'Eli',text:'Fay and Hal are both Tricksters.',rule:{t:'allOf',names:['Fay','Hal'],kind:'lie'}},
      {speaker:'Fay',text:'Eli and Gus are different types.',rule:{t:'differ',a:'Eli',b:'Gus'}},
      {speaker:'Gus',text:'At most two of us are Oracles.',rule:{t:'count',op:'atMost',n:2,kind:'truth'}},
      {speaker:'Hal',text:'If Eli is an Oracle, then Fay is an Oracle.',rule:{t:'ifThen',a:'Eli',b:'Fay'}},
    ],
  }},
  {difficulty:'expert',puzzle:{
    title:'The Jester Court',
    story:'In the court of King Orrin, Heralds speak only truth and Jesters speak only lies. Five courtiers line up before the throne, and the king demands to know who is who.',
    truthLabel:'Herald',lieLabel:'Jester',
    people:['Mara','Nils','Odd','Pia','Quin'],
    solution:[true,false,false,true,false],
    statements:[
      {speaker:'Mara',text:'If Nils is a Herald, then Odd is a Herald.',rule:{t:'ifThen',a:'Nils',b:'Odd'}},
      {speaker:'Nils',text:'Pia and I are the same type.',rule:{t:'same',a:'Pia',b:'Nils'}},
      {speaker:'Odd',text:'Exactly one of us is a Herald.',rule:{t:'count',op:'exactly',n:1,kind:'truth'}},
      {speaker:'Pia',text:'Mara is a Herald, or Quin is.',rule:{t:'anyOf',names:['Mara','Quin'],kind:'truth'}},
      {speaker:'Quin',text:'Nils and Odd are both Heralds.',rule:{t:'allOf',names:['Nils','Odd'],kind:'truth'}},
    ],
  }},
];
