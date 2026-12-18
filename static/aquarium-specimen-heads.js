/* Share the anatomical koi head with the Aquarium X-ray. All four koi use
 * the same landmark map, with different proportions and fin lengths. */
import {cranium} from './aquarium-cranium.js';

export const profiles=[
  {name:'Pearl',neck:218,end:779,count:36,depth:1,fin:1.17,fork:139},
  {name:'Mist',neck:207,end:807,count:36,depth:.9,fin:.95,fork:116},
  {name:'Moon',neck:229,end:793,count:36,depth:1.07,fin:1.03,fork:131},
  {name:'Reed',neck:201,end:748,count:36,depth:.94,fin:1.32,fork:151},
];

export function skull(profile,anchors){
  const g=cranium(name=>({joints:[anchors[name],0,0,0],weights:[1,0,0,0]}),{density:.64,engraved:true});
  // Place the occipital wall at the first vertebra. Keep the socket
  // and jaw profiles in their original proportions as the head scales.
  const scale=profile.neck/.292;
  return g.translate(.655,0,0).scale(scale,scale,scale);
}
