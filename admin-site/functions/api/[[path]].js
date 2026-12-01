import {onRequest as handler} from "../../lib/admin-api.js";
export function onRequest(context){if(!context.data.previewEnv)return Response.json({error:"Test access required."},{status:503});return handler({...context,env:context.data.previewEnv});}
