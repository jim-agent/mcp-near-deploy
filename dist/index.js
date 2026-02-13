#!/usr/bin/env node
"use strict";
/**
 * MCP Server: NEAR Contract Deployer
 *
 * Allows Claude to deploy, initialize, and upgrade NEAR smart contracts.
 *
 * Tools:
 * - deploy_contract: Deploy WASM to a NEAR account
 * - initialize_contract: Call init method after deployment
 * - upgrade_contract: Upgrade existing contract with new WASM
 * - get_deployment_status: Check if account has a contract deployed
 * - estimate_deployment_cost: Calculate storage cost for deployment
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const index_js_1 = require("@modelcontextprotocol/sdk/server/index.js");
const stdio_js_1 = require("@modelcontextprotocol/sdk/server/stdio.js");
const types_js_1 = require("@modelcontextprotocol/sdk/types.js");
const nearAPI = __importStar(require("near-api-js"));
const promises_1 = require("fs/promises");
const fs_1 = require("fs");
const os_1 = require("os");
const path_1 = require("path");
// NEAR RPC endpoints
const NEAR_RPC = {
    mainnet: 'https://rpc.mainnet.near.org',
    testnet: 'https://rpc.testnet.near.org',
};
// Storage cost per byte in yoctoNEAR (1 byte = 0.00001 NEAR)
const STORAGE_COST_PER_BYTE = BigInt('10000000000000000000'); // 0.00001 NEAR in yoctoNEAR
class NearDeployServer {
    server;
    constructor() {
        this.server = new index_js_1.Server({ name: 'near-contract-deployer', version: '1.0.0' }, { capabilities: { tools: {} } });
        this.setupHandlers();
    }
    async rpcCall(network, method, params) {
        const response = await fetch(NEAR_RPC[network], {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                jsonrpc: '2.0',
                id: 'dontcare',
                method,
                params,
            }),
        });
        const data = await response.json();
        if (data.error) {
            throw new Error(data.error.message || data.error.data || JSON.stringify(data.error));
        }
        return data.result;
    }
    async loadCredentials(accountId, network) {
        // Try multiple credential locations
        const credentialPaths = [
            (0, path_1.join)((0, os_1.homedir)(), '.near-credentials', network, `${accountId}.json`),
            (0, path_1.join)((0, os_1.homedir)(), '.near', 'credentials', network, `${accountId}.json`),
            (0, path_1.join)(process.cwd(), '.near-credentials', network, `${accountId}.json`),
        ];
        for (const credPath of credentialPaths) {
            if ((0, fs_1.existsSync)(credPath)) {
                try {
                    const credData = JSON.parse(await (0, promises_1.readFile)(credPath, 'utf-8'));
                    if (credData.private_key) {
                        return nearAPI.KeyPair.fromString(credData.private_key);
                    }
                    if (credData.secret_key) {
                        return nearAPI.KeyPair.fromString(credData.secret_key);
                    }
                }
                catch {
                    continue;
                }
            }
        }
        return null;
    }
    async getNearConnection(network, accountId, privateKey) {
        let keyPair = null;
        // Use provided private key or load from credentials
        if (privateKey) {
            keyPair = nearAPI.KeyPair.fromString(privateKey);
        }
        else {
            keyPair = await this.loadCredentials(accountId, network);
        }
        if (!keyPair) {
            throw new Error(`No credentials found for ${accountId} on ${network}. ` +
                `Please provide a private_key or ensure credentials exist at ~/.near-credentials/${network}/${accountId}.json`);
        }
        const keyStore = new nearAPI.keyStores.InMemoryKeyStore();
        await keyStore.setKey(network, accountId, keyPair);
        const config = {
            networkId: network,
            nodeUrl: NEAR_RPC[network],
            keyStore,
            headers: {},
        };
        const near = await nearAPI.connect(config);
        const account = await near.account(accountId);
        return { near, account };
    }
    formatNear(yoctoNear) {
        const value = typeof yoctoNear === 'string' ? BigInt(yoctoNear) : yoctoNear;
        const nearValue = Number(value) / 1e24;
        return `${nearValue.toFixed(6)} NEAR`;
    }
    setupHandlers() {
        // List available tools
        this.server.setRequestHandler(types_js_1.ListToolsRequestSchema, async () => {
            const tools = [
                {
                    name: 'deploy_contract',
                    description: 'Deploy a WebAssembly (WASM) smart contract to a NEAR account. Requires the deployer account to have sufficient balance for storage costs.',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            account_id: {
                                type: 'string',
                                description: 'The NEAR account ID to deploy the contract to (e.g., "mycontract.testnet")',
                            },
                            wasm_path: {
                                type: 'string',
                                description: 'Path to the compiled WASM file',
                            },
                            wasm_base64: {
                                type: 'string',
                                description: 'Alternative: Base64-encoded WASM bytes (use instead of wasm_path)',
                            },
                            network: {
                                type: 'string',
                                enum: ['mainnet', 'testnet'],
                                description: 'NEAR network to deploy to (default: testnet)',
                            },
                            private_key: {
                                type: 'string',
                                description: 'Optional: Private key for signing (ed25519:xxx format). If not provided, uses ~/.near-credentials/',
                            },
                        },
                        required: ['account_id'],
                    },
                },
                {
                    name: 'initialize_contract',
                    description: 'Call an initialization method on a deployed contract. Most contracts require this after deployment.',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            contract_id: {
                                type: 'string',
                                description: 'The NEAR account ID of the deployed contract',
                            },
                            method_name: {
                                type: 'string',
                                description: 'Name of the init method (commonly "new" or "init")',
                            },
                            args: {
                                type: 'object',
                                description: 'Initialization arguments as JSON object',
                            },
                            deposit: {
                                type: 'string',
                                description: 'Optional: NEAR amount to attach (in NEAR, e.g., "1.5")',
                            },
                            gas: {
                                type: 'string',
                                description: 'Optional: Gas limit in TGas (default: 100)',
                            },
                            network: {
                                type: 'string',
                                enum: ['mainnet', 'testnet'],
                                description: 'NEAR network (default: testnet)',
                            },
                            private_key: {
                                type: 'string',
                                description: 'Optional: Private key for signing',
                            },
                        },
                        required: ['contract_id', 'method_name'],
                    },
                },
                {
                    name: 'upgrade_contract',
                    description: 'Upgrade an existing contract with new WASM code. The contract must be owned by the signer.',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            contract_id: {
                                type: 'string',
                                description: 'The NEAR account ID of the contract to upgrade',
                            },
                            wasm_path: {
                                type: 'string',
                                description: 'Path to the new compiled WASM file',
                            },
                            wasm_base64: {
                                type: 'string',
                                description: 'Alternative: Base64-encoded new WASM bytes',
                            },
                            migrate_method: {
                                type: 'string',
                                description: 'Optional: Migration method to call after upgrade (e.g., "migrate")',
                            },
                            migrate_args: {
                                type: 'object',
                                description: 'Optional: Arguments for migration method',
                            },
                            network: {
                                type: 'string',
                                enum: ['mainnet', 'testnet'],
                                description: 'NEAR network (default: testnet)',
                            },
                            private_key: {
                                type: 'string',
                                description: 'Optional: Private key for signing',
                            },
                        },
                        required: ['contract_id'],
                    },
                },
                {
                    name: 'get_deployment_status',
                    description: 'Check if a NEAR account has a smart contract deployed and get deployment details.',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            account_id: {
                                type: 'string',
                                description: 'The NEAR account ID to check',
                            },
                            network: {
                                type: 'string',
                                enum: ['mainnet', 'testnet'],
                                description: 'NEAR network to query (default: mainnet)',
                            },
                        },
                        required: ['account_id'],
                    },
                },
                {
                    name: 'estimate_deployment_cost',
                    description: 'Calculate the storage cost for deploying a WASM contract before actually deploying.',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            wasm_path: {
                                type: 'string',
                                description: 'Path to the compiled WASM file',
                            },
                            wasm_base64: {
                                type: 'string',
                                description: 'Alternative: Base64-encoded WASM bytes',
                            },
                            wasm_size_bytes: {
                                type: 'number',
                                description: 'Alternative: Provide WASM size directly in bytes',
                            },
                        },
                    },
                },
            ];
            return { tools };
        });
        // Handle tool calls
        this.server.setRequestHandler(types_js_1.CallToolRequestSchema, async (request) => {
            const { name, arguments: args } = request.params;
            try {
                switch (name) {
                    case 'deploy_contract':
                        return await this.deployContract(args);
                    case 'initialize_contract':
                        return await this.initializeContract(args);
                    case 'upgrade_contract':
                        return await this.upgradeContract(args);
                    case 'get_deployment_status':
                        return await this.getDeploymentStatus(args);
                    case 'estimate_deployment_cost':
                        return await this.estimateDeploymentCost(args);
                    default:
                        return {
                            content: [{ type: 'text', text: `Unknown tool: ${name}` }],
                            isError: true,
                        };
                }
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                return {
                    content: [{ type: 'text', text: `Error: ${message}` }],
                    isError: true,
                };
            }
        });
    }
    async loadWasm(args) {
        if (args.wasm_base64) {
            return Uint8Array.from(Buffer.from(args.wasm_base64, 'base64'));
        }
        if (args.wasm_path) {
            if (!(0, fs_1.existsSync)(args.wasm_path)) {
                throw new Error(`WASM file not found: ${args.wasm_path}`);
            }
            const wasmBuffer = await (0, promises_1.readFile)(args.wasm_path);
            return new Uint8Array(wasmBuffer);
        }
        throw new Error('Either wasm_path or wasm_base64 must be provided');
    }
    async deployContract(args) {
        const network = (args.network || 'testnet');
        const accountId = args.account_id;
        // Load WASM
        const wasmBytes = await this.loadWasm(args);
        const wasmSize = wasmBytes.length;
        // Calculate storage cost
        const storageCost = BigInt(wasmSize) * STORAGE_COST_PER_BYTE;
        // Get connection with signing capability
        const { account } = await this.getNearConnection(network, accountId, args.private_key);
        // Deploy the contract
        const result = await account.deployContract(wasmBytes);
        const deploymentResult = {
            success: true,
            transactionHash: result.transaction.hash,
            contractId: accountId,
            network,
            wasmSize,
            storageCost: this.formatNear(storageCost),
        };
        const output = `
✅ CONTRACT DEPLOYED SUCCESSFULLY

📋 Deployment Details:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Contract ID:     ${deploymentResult.contractId}
  Network:         ${deploymentResult.network}
  WASM Size:       ${(deploymentResult.wasmSize / 1024).toFixed(2)} KB
  Storage Cost:    ${deploymentResult.storageCost}
  Transaction:     ${deploymentResult.transactionHash}

🔗 Explorer: https://explorer.${network === 'mainnet' ? '' : 'testnet.'}near.org/transactions/${deploymentResult.transactionHash}

📝 Next Steps:
  1. Initialize the contract using initialize_contract()
  2. Verify deployment with get_deployment_status()
`;
        return {
            content: [{ type: 'text', text: output.trim() }],
        };
    }
    async initializeContract(args) {
        const network = (args.network || 'testnet');
        const contractId = args.contract_id;
        const methodName = args.method_name;
        const methodArgs = args.args || {};
        // Parse gas (default 100 TGas)
        const gasLimit = args.gas ? BigInt(args.gas) * BigInt(1e12) : BigInt(100e12);
        // Parse deposit (default 0)
        const deposit = args.deposit
            ? BigInt(Math.floor(parseFloat(args.deposit) * 1e24))
            : BigInt(0);
        // Get connection
        const { account } = await this.getNearConnection(network, contractId, args.private_key);
        // Call the init method
        const result = await account.functionCall({
            contractId,
            methodName,
            args: methodArgs,
            gas: gasLimit,
            attachedDeposit: deposit,
        });
        // Try to decode return value
        let returnValue = null;
        if (result.status && typeof result.status === 'object' && 'SuccessValue' in result.status) {
            try {
                const decoded = Buffer.from(result.status.SuccessValue, 'base64').toString('utf-8');
                returnValue = decoded ? JSON.parse(decoded) : null;
            }
            catch {
                returnValue = result.status.SuccessValue;
            }
        }
        const initResult = {
            success: true,
            transactionHash: result.transaction.hash,
            contractId,
            method: methodName,
            returnValue,
        };
        const output = `
✅ CONTRACT INITIALIZED SUCCESSFULLY

📋 Initialization Details:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Contract ID:     ${initResult.contractId}
  Method:          ${initResult.method}
  Arguments:       ${JSON.stringify(methodArgs, null, 2)}
  Transaction:     ${initResult.transactionHash}
${returnValue ? `  Return Value:   ${JSON.stringify(returnValue)}` : ''}

🔗 Explorer: https://explorer.${network === 'mainnet' ? '' : 'testnet.'}near.org/transactions/${initResult.transactionHash}

✨ The contract is now ready to use!
`;
        return {
            content: [{ type: 'text', text: output.trim() }],
        };
    }
    async upgradeContract(args) {
        const network = (args.network || 'testnet');
        const contractId = args.contract_id;
        // Load new WASM
        const wasmBytes = await this.loadWasm(args);
        const wasmSize = wasmBytes.length;
        const storageCost = BigInt(wasmSize) * STORAGE_COST_PER_BYTE;
        // Get connection
        const { account } = await this.getNearConnection(network, contractId, args.private_key);
        // Deploy the new contract code
        const deployResult = await account.deployContract(wasmBytes);
        let migrationResult = null;
        // Run migration if specified
        if (args.migrate_method) {
            try {
                migrationResult = await account.functionCall({
                    contractId,
                    methodName: args.migrate_method,
                    args: args.migrate_args || {},
                    gas: BigInt(200e12), // 200 TGas for migration
                });
            }
            catch (error) {
                const errMsg = error instanceof Error ? error.message : String(error);
                const output = `
⚠️ CONTRACT UPGRADED BUT MIGRATION FAILED

📋 Upgrade Details:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Contract ID:     ${contractId}
  Network:         ${network}
  New WASM Size:   ${(wasmSize / 1024).toFixed(2)} KB
  Deploy TX:       ${deployResult.transaction.hash}
  
❌ Migration Error: ${errMsg}

⚠️ The contract code has been updated, but the migration method failed.
   You may need to call the migration manually or fix the issue.
`;
                return {
                    content: [{ type: 'text', text: output.trim() }],
                };
            }
        }
        const output = `
✅ CONTRACT UPGRADED SUCCESSFULLY

📋 Upgrade Details:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Contract ID:     ${contractId}
  Network:         ${network}
  New WASM Size:   ${(wasmSize / 1024).toFixed(2)} KB
  Storage Cost:    ${this.formatNear(storageCost)}
  Deploy TX:       ${deployResult.transaction.hash}
${migrationResult ? `  Migration TX:   ${migrationResult.transaction.hash}` : ''}

🔗 Explorer: https://explorer.${network === 'mainnet' ? '' : 'testnet.'}near.org/transactions/${deployResult.transaction.hash}

${args.migrate_method ? '✨ Migration completed successfully!' : '📝 Remember to run any necessary migration methods.'}
`;
        return {
            content: [{ type: 'text', text: output.trim() }],
        };
    }
    async getDeploymentStatus(args) {
        const network = (args.network || 'mainnet');
        const accountId = args.account_id;
        let status = {
            hasContract: false,
            contractId: accountId,
            network,
        };
        try {
            // Get account info
            const accountInfo = await this.rpcCall(network, 'query', {
                request_type: 'view_account',
                finality: 'final',
                account_id: accountId,
            });
            status.balance = this.formatNear(accountInfo.amount);
            status.storageUsage = accountInfo.storage_usage;
            status.storageUsageNear = this.formatNear(BigInt(accountInfo.storage_usage) * STORAGE_COST_PER_BYTE);
            // Try to get contract code
            try {
                const codeInfo = await this.rpcCall(network, 'query', {
                    request_type: 'view_code',
                    finality: 'final',
                    account_id: accountId,
                });
                if (codeInfo.code_base64 && codeInfo.code_base64.length > 0) {
                    status.hasContract = true;
                    status.codeHash = codeInfo.hash;
                }
            }
            catch {
                // No contract deployed
                status.hasContract = false;
            }
        }
        catch (error) {
            const errMsg = error instanceof Error ? error.message : String(error);
            status.error = errMsg;
        }
        let output;
        if (status.error) {
            output = `
❌ ACCOUNT NOT FOUND

  Account:  ${status.contractId}
  Network:  ${status.network}
  Error:    ${status.error}

💡 This account may not exist. Create it first before deploying.
`;
        }
        else if (status.hasContract) {
            output = `
✅ CONTRACT IS DEPLOYED

📋 Deployment Status:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Contract ID:     ${status.contractId}
  Network:         ${status.network}
  Code Hash:       ${status.codeHash}
  Storage Used:    ${status.storageUsage?.toLocaleString()} bytes
  Storage Cost:    ${status.storageUsageNear}
  Balance:         ${status.balance}

🔗 Explorer: https://explorer.${network === 'mainnet' ? '' : 'testnet.'}near.org/accounts/${accountId}

✨ Contract is ready to interact with!
`;
        }
        else {
            output = `
⚪ NO CONTRACT DEPLOYED

📋 Account Status:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Account ID:      ${status.contractId}
  Network:         ${status.network}
  Balance:         ${status.balance}
  Storage Used:    ${status.storageUsage?.toLocaleString()} bytes

💡 This account exists but has no contract deployed.
   Use deploy_contract() to deploy a smart contract.
`;
        }
        return {
            content: [{ type: 'text', text: output.trim() }],
        };
    }
    async estimateDeploymentCost(args) {
        let wasmSize;
        if (args.wasm_size_bytes) {
            wasmSize = args.wasm_size_bytes;
        }
        else if (args.wasm_path || args.wasm_base64) {
            const wasmBytes = await this.loadWasm(args);
            wasmSize = wasmBytes.length;
        }
        else {
            throw new Error('Provide wasm_path, wasm_base64, or wasm_size_bytes');
        }
        // Storage cost calculation
        const storageCostYocto = BigInt(wasmSize) * STORAGE_COST_PER_BYTE;
        // Estimated gas for deployment (typically ~10-50 TGas depending on size)
        const baseGas = BigInt(10e12); // 10 TGas base
        const sizeGas = BigInt(wasmSize) * BigInt(10e6); // Additional gas per byte
        const totalGas = baseGas + sizeGas;
        // Gas price estimate (varies, using conservative estimate)
        const gasPrice = BigInt(1e8); // 0.0001 NEAR per TGas
        const gasCost = (totalGas / BigInt(1e12)) * gasPrice * BigInt(1e12);
        const totalCost = storageCostYocto + gasCost;
        const estimate = {
            wasmSize,
            storageCostYocto: storageCostYocto.toString(),
            storageCostNear: this.formatNear(storageCostYocto),
            estimatedGas: `${Number(totalGas / BigInt(1e12))} TGas`,
            totalEstimatedCost: this.formatNear(totalCost),
            recommendation: this.getRecommendation(wasmSize, storageCostYocto),
        };
        const output = `
💰 DEPLOYMENT COST ESTIMATE

📊 Cost Breakdown:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  WASM Size:       ${(estimate.wasmSize / 1024).toFixed(2)} KB (${estimate.wasmSize.toLocaleString()} bytes)
  
  Storage Cost:    ${estimate.storageCostNear}
                   (${estimate.storageCostYocto} yoctoNEAR)
  
  Estimated Gas:   ${estimate.estimatedGas}
  Gas Cost:        ~${this.formatNear(gasCost)}
  
  ─────────────────────────────────
  Total Estimate:  ${estimate.totalEstimatedCost}

💡 Recommendation:
   ${estimate.recommendation}

📝 Notes:
   • Storage costs are exact (1 byte = 0.00001 NEAR)
   • Gas costs may vary based on network conditions
   • Add ~10% buffer for safety
`;
        return {
            content: [{ type: 'text', text: output.trim() }],
        };
    }
    getRecommendation(wasmSize, storageCost) {
        const nearCost = Number(storageCost) / 1e24;
        if (wasmSize > 4 * 1024 * 1024) {
            return '⚠️ Contract is very large (>4MB). Consider optimizing WASM size with wasm-opt or splitting functionality.';
        }
        if (wasmSize > 1024 * 1024) {
            return '⚡ Large contract (>1MB). Consider using wasm-opt -Oz for size optimization.';
        }
        if (nearCost > 5) {
            return '💸 Storage cost is significant. Ensure account has sufficient NEAR balance.';
        }
        if (wasmSize < 50 * 1024) {
            return '✅ Contract size is efficient! Good optimization.';
        }
        return '✅ Contract size is reasonable. Deployment should proceed smoothly.';
    }
    async run() {
        const transport = new stdio_js_1.StdioServerTransport();
        await this.server.connect(transport);
        console.error('NEAR Contract Deployer MCP server running on stdio');
    }
}
// Run the server
const server = new NearDeployServer();
server.run().catch(console.error);
