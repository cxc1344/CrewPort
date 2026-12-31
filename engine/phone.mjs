import {prepare,bin,args} from './profile.mjs'
import { pathToFileURL } from 'node:url'
const port=Number(process.argv[2])
if (!Number.isInteger(port)||port<1024||port>65535) throw Error('invalid port')
process.chdir(prepare(process.env.DSH_HOME))
process.argv=[process.execPath, bin, ...args(port)]
const {runCli}=await import(pathToFileURL(bin))
await runCli()
