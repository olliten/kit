import { spawn, spawnSync } from "node:child_process";
import { availableParallelism } from "node:os";

                            
      
                    
                            
                 
                   
                                                                                          
         
                                                                                                
                
                                                                                                              
                               
                 
                        
                                                
 

const KEPT = 64 * 1024;
const activeGroups = new Set        ();
let cleanupRegistered = false;

function ensureCleanup()       {
  if (cleanupRegistered) return;
  cleanupRegistered = true;
  for (const signal of ["SIGINT", "SIGTERM"]         ) {
    process.once(signal, () => {
      for (const pid of activeGroups) {
        try {
          process.kill(process.platform === "win32" ? pid : -pid, signal);
        } catch {
          void 0;
        }
      }
      activeGroups.clear();
      process.exitCode = signal === "SIGINT" ? 130 : 143;
      process.exit();
    });
  }
}

function shell(
  line        ,
  cwd        ,
  env                                  ,
)                                                                     {
  return new Promise((resolve) => {
    ensureCleanup();
    const detached = process.platform !== "win32";
    const child = spawn(line, { cwd, shell: true, detached, env: { ...process.env, ...env } });
    const pid = child.pid;
    if (pid !== undefined) activeGroups.add(pid);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk        ) => (stdout = (stdout + chunk.toString("utf8")).slice(-KEPT)));
    child.stderr.on("data", (chunk        ) => (stderr = (stderr + chunk.toString("utf8")).slice(-KEPT)));
    child.on("close", (status) => {
      if (pid !== undefined) activeGroups.delete(pid);
      resolve({ stdout, stderr, status });
    });
    child.on("error", (error) => {
      if (pid !== undefined) activeGroups.delete(pid);
      resolve({ stdout, stderr: stderr + error.message, status: null });
    });
  });
}

export const processes            = {
  run(command, args, cwd, input) {
    const result = spawnSync(command, [...args], {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      ...(cwd === undefined ? {} : { cwd }),
      ...(input === undefined ? {} : { input }),
    });
    return { stdout: result.stdout, stderr: result.stderr, status: result.status };
  },
  async shells(lines, cwd) {
    const results                                                              = [];
    let next = 0;
    const worker = async ()                => {
      for (let at = next++; at < lines.length; at = next++) {
        const job = lines[at];
        if (job !== undefined) results[at] = await shell(job.line, cwd, job.env);
      }
    };
    await Promise.all(Array.from({ length: Math.min(availableParallelism(), lines.length) }, worker));
    return results;
  },
  progress(line) {
    if (process.env["VITEST"] === undefined) process.stderr.write(`[kit] ${line}\n`);
  },
  node: () => process.execPath,
  parallelism: () => availableParallelism(),
  environment: (name) => process.env[name],
};
