import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { parseWithZod } from "../common/zod-validation.pipe";
import {
  listNodesQuerySchema,
  nodeTypeParamSchema,
  nodeVersionParamSchema,
  validateNodeRequestSchema,
} from "./nodes.dto";
import { NodesService } from "./nodes.service";

@ApiTags("nodes")
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller("nodes")
export class NodesController {
  constructor(@Inject(NodesService) private readonly nodesService: NodesService) {}

  @Get()
  @ApiOperation({ summary: "List all registered browser-safe node manifests" })
  list(@Query() query: unknown) {
    const dto = parseWithZod(listNodesQuerySchema, query);
    return this.nodesService.listNodes(dto);
  }

  // Declared before :type routes so NestJS matches POST /nodes/validate explicitly.
  @Post("validate")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Validate a node configuration and optional port connection" })
  validate(@Body() body: unknown) {
    const dto = parseWithZod(validateNodeRequestSchema, body);
    return this.nodesService.validateNodeConfig(
      dto.type,
      dto.version,
      dto.config,
      dto.connection,
    );
  }

  @Get(":type")
  @ApiOperation({ summary: "List supported versions and manifests for a node type" })
  getByType(@Param("type") rawType: string) {
    const type = parseWithZod(nodeTypeParamSchema, rawType, "INVALID_NODE_TYPE");
    return this.nodesService.getNodeVersions(type);
  }

  @Get(":type/:version")
  @ApiOperation({ summary: "Get exact browser-safe manifest for a node type and version" })
  getByTypeAndVersion(@Param("type") rawType: string, @Param("version") rawVersion: string) {
    const type = parseWithZod(nodeTypeParamSchema, rawType, "INVALID_NODE_TYPE");
    const version = parseWithZod(nodeVersionParamSchema, rawVersion, "INVALID_NODE_VERSION");
    return this.nodesService.getNodeManifest(type, version);
  }
}
