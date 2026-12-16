# Native MCP and LSP configuration API

Native config documents are JSON, limited to 1 MiB, and stored where omo reads them: MCP servers in `.omo/agent/mcp.json`, language servers in `.omo/lsp-client.json`. Writes replace files atomically. Account files are written as their owning OS user with mode `0600`; project files use the project file mode and inherit its ACL. Symlinks and non-regular target files are rejected.

## Routes

| Method and path | Access | Behavior |
|---|---|---|
| `GET /api/me/native-config/{kind}` | Authenticated | Read the signed-in user's config. In multi-user mode `{kind}` is `mcp` or `lsp`; MCP content is merged with administrator defaults before returning. Outside multi-user mode only the local admin can use the server-home config. |
| `PUT /api/me/native-config/{kind}` | Authenticated | Write the signed-in user's config. Outside multi-user mode only the local admin can write the server-home config. |
| `GET /api/admin/native-config/{kind}` | Admin | Read global defaults from the server home. |
| `PUT /api/admin/native-config/{kind}` | Admin | Write global defaults in the server home. |
| `GET /api/workspaces/{wsId}/native-config/{kind}` | Project editor or owner | Read the project-local config. |
| `PUT /api/workspaces/{wsId}/native-config/{kind}` | Project editor or owner | Write the project-local config. |

`{kind}` is `mcp` or `lsp`. PUT bodies have exactly one field, `{"content":"<native JSON document>"}`. Unknown body fields, malformed JSON, and trailing JSON are rejected. Successful responses have the typed shape:

```json
{"path":"/absolute/path/.omo/agent/mcp.json","exists":true,"content":"{\"mcpServers\":{}}"}
```

A missing file returns the same shape with `exists:false` and empty content. Error responses expose stable error codes, not config contents.

MCP documents validate server structure and merge global defaults first, then user entries by server name; a user entry replaces a same-named default. Project LSP documents cannot contain `command` or `env`; user LSP documents may contain those fields. Project access is resolved by the regular workspace authorization policy before any file access.
