// Stand-in for @azure/functions used by the dev server and tests: records the routes the API registers.
const routes = [];
module.exports = { app: { http(name, o) { routes.push({ name, ...o }); } }, __routes: routes };
