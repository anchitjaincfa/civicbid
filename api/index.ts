import type { IncomingMessage,ServerResponse } from 'node:http';
import {defaultService} from '../server/service.js';
export default async function handler(req:IncomingMessage,res:ServerResponse){await defaultService.handle(req,res);}
