import { handleHandover } from "../src/http.js";

export default { fetch: (request: Request) => handleHandover(request) };
