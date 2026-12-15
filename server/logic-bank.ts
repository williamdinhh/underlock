import type {LogicClue,LogicPuzzle} from './logic.ts';

function riddle(title:string,story:string,axis:string,categories:LogicPuzzle['categories'],rows:string[][],clues:LogicClue[]):LogicPuzzle {
  const solution = categories.map((category,c) => rows.map(row => category.values.indexOf(row[c]!)));
  return {title,story,axis,categories,solution,clues};
}

/** Handcrafted offline riddles. tests/logic.test.ts proves each is unique and has no redundant clue. */
export const logicBank:readonly {difficulty:'hard'|'expert';puzzle:LogicPuzzle}[] = [
  {difficulty:'hard',puzzle:riddle(
    'The Lighthouse Keepers',
    'Four keepers tend four lighthouses along one stretch of coast. Each tower burns a different lamp colour and hosts a different bird. Work out who keeps what.',
    'tower',
    [{name:'Keeper',values:['Ada','Bram','Cleo','Dev']},{name:'Lamp',values:['Amber','Blue','Green','Red']},{name:'Bird',values:['Gull','Owl','Heron','Puffin']}],
    [['Cleo','Blue','Owl'],['Ada','Red','Gull'],['Dev','Amber','Puffin'],['Bram','Green','Heron']],
    [
      {text:"Ada's tower stands right beside the tower with the owl.",rule:{t:'adjacent',a:'Ada',b:'Owl'}},
      {text:'The puffin nests in the tower of either Bram or Dev.',rule:{t:'either',a:'Puffin',b:'Bram',c:'Dev'}},
      {text:'The amber lamp burns strictly between the heron and the owl.',rule:{t:'between',a:'Amber',b:'Heron',c:'Owl'}},
      {text:"Ada's tower lies strictly between the amber lamp and the blue lamp.",rule:{t:'between',a:'Ada',b:'Amber',c:'Blue'}},
      {text:"Cleo's tower is directly left of Ada's.",rule:{t:'leftOf',a:'Cleo',b:'Ada'}},
      {text:'The green lamp belongs to either Bram or Cleo.',rule:{t:'either',a:'Green',b:'Bram',c:'Cleo'}},
    ],
  )},
  {difficulty:'hard',puzzle:riddle(
    'Midnight at the Museum',
    'Four night guards each watch one gallery in a single corridor. Each carries one key and one gadget. The curator wants the full rota before sunrise.',
    'gallery',
    [{name:'Guard',values:['Iris','Jonah','Kemi','Lars']},{name:'Key',values:['Brass','Silver','Iron','Gold']},{name:'Gadget',values:['Torch','Radio','Camera','Whistle']}],
    [['Iris','Brass','Torch'],['Kemi','Silver','Camera'],['Jonah','Gold','Whistle'],['Lars','Iron','Radio']],
    [
      {text:'The iron key and the camera are never in neighbouring galleries.',rule:{t:'notAdjacent',a:'Iron',b:'Camera'}},
      {text:'The gold key is carried by Lars or goes with the whistle, but not both.',rule:{t:'either',a:'Gold',b:'Lars',c:'Whistle'}},
      {text:"Kemi's gallery is strictly between the iron key and the torch.",rule:{t:'between',a:'Kemi',b:'Iron',c:'Torch'}},
      {text:'The silver key is carried strictly between the gold key and Iris.',rule:{t:'between',a:'Silver',b:'Gold',c:'Iris'}},
      {text:'The camera is held strictly between Iris and the iron key.',rule:{t:'between',a:'Camera',b:'Iris',c:'Iron'}},
      {text:"The camera is in the gallery directly left of Jonah's.",rule:{t:'leftOf',a:'Camera',b:'Jonah'}},
    ],
  )},
  {difficulty:'expert',puzzle:riddle(
    'The Rooftop Tea Party',
    'Five guests sit along one long table on a rooftop, each with a different tea and a different hat. Read the whispers and seat them all.',
    'seat',
    [{name:'Guest',values:['Mara','Noor','Odile','Pip','Quill']},{name:'Tea',values:['Jasmine','Earl Grey','Mint','Oolong','Chai']},{name:'Hat',values:['Bowler','Beret','Fez','Top hat','Cap']}],
    [['Quill','Chai','Cap'],['Pip','Oolong','Top hat'],['Noor','Earl Grey','Bowler'],['Odile','Mint','Fez'],['Mara','Jasmine','Beret']],
    [
      {text:'Odile sits strictly between the beret and Pip.',rule:{t:'between',a:'Odile',b:'Beret',c:'Pip'}},
      {text:'The fez is strictly between Mara and the top hat.',rule:{t:'between',a:'Fez',b:'Mara',c:'Top hat'}},
      {text:'Mara either wears the fez or drinks jasmine, but not both.',rule:{t:'either',a:'Mara',b:'Fez',c:'Jasmine'}},
      {text:'Pip sits strictly between the fez and Quill.',rule:{t:'between',a:'Pip',b:'Fez',c:'Quill'}},
      {text:'Noor drinks either Earl Grey or oolong.',rule:{t:'either',a:'Noor',b:'Earl Grey',c:'Oolong'}},
      {text:'Pip drinks the oolong.',rule:{t:'same',a:'Pip',b:'Oolong'}},
      {text:'The bowler hat is strictly between the mint drinker and Pip.',rule:{t:'between',a:'Bowler',b:'Mint',c:'Pip'}},
      {text:'Noor sits directly left of Odile.',rule:{t:'leftOf',a:'Noor',b:'Odile'}},
      {text:'Pip sits right next to the guest in the cap.',rule:{t:'adjacent',a:'Pip',b:'Cap'}},
    ],
  )},
];
