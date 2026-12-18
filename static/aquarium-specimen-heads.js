/* Share the anatomical koi head with the Aquarium X-ray. All four koi use
 * the same landmark map, with different proportions and fin lengths. */
import {cranium} from './aquarium-cranium.js';

export {profiles} from './aquarium-swim.js';

export function skull(profile,anchors){
  const g=cranium(name=>({joints:[anchors[name],0,0,0],weights:[1,0,0,0]}),{density:.64,engraved:true});
  // Place the occipital wall at the first vertebra. Keep the socket
  // and jaw profiles in their original proportions as the head scales.
  const scale=profile.neck/.292;
  return g.translate(.655,0,0).scale(scale,scale,scale);
}
