                                                      
import { browserCapture } from "../src/substrate/adapters/browser-capture.js";
import {
                    
  browserProofEnvironment,
  recordBrowserProof,
} from "../src/substrate/compositions/browser-proof.js";

                             

export async function browserProof(
  context                ,
  options                           ,
)                        {
  const environment = browserProofEnvironment();
  const active = Boolean(environment.coverage && environment.test && environment.runtime);
  return recordBrowserProof(active ? await browserCapture.start(context) : undefined, options, environment);
}
