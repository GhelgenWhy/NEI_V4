mod mcp;

use std::fs;
use std::io;
use std::path::PathBuf;

use chrono::Utc;
use clap::{Parser, Subcommand};
use nei_core::service::{entity, graph, proposal, search, task_engine, today, workspace};
use nei_core::{
    Actor, ApiError, CanvasPositionInput, CreateWorkspaceInput, DomainError, EntityFilter,
    EntityType, ErrorCode, GraphQueryInput, ProposalOperation, SearchInput, Vault,
};
use serde::Serialize;

#[derive(Parser)]
#[command(name = "nei", version, about = "NEI v4 local-first knowledge & execution graph CLI")]
struct Cli {
    /// Path to the NEI vault directory (containing nei.db)
    #[arg(long, global = true)]
    vault: Option<PathBuf>,

    /// Output JSON (default true for agent interoperability)
    #[arg(long, global = true, default_value_t = true)]
    json: bool,

    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    Entity {
        #[command(subcommand)]
        action: EntityCmd,
    },
    Graph {
        #[command(subcommand)]
        action: GraphCmd,
    },
    Tasks {
        #[command(subcommand)]
        action: TasksCmd,
    },
    Today {
        #[arg(long)]
        local_date: Option<String>,
    },
    Proposal {
        #[command(subcommand)]
        action: ProposalCmd,
    },
    Workspace {
        #[command(subcommand)]
        action: WorkspaceCmd,
    },
    /// Run MCP JSON-RPC 2.0 server over stdin/stdout
    McpStdio,
}

#[derive(Subcommand)]
enum EntityCmd {
    Search {
        #[arg(long)]
        query: String,
        #[arg(long)]
        limit: Option<u32>,
    },
    Get {
        id: String,
    },
    List {
        #[arg(long)]
        entity_type: Option<String>,
        #[arg(long)]
        status: Option<String>,
        #[arg(long)]
        limit: Option<u32>,
    },
}

#[derive(Subcommand)]
enum GraphCmd {
    Query {
        #[arg(long)]
        root: Option<String>,
        #[arg(long)]
        depth: Option<u32>,
        #[arg(long)]
        limit: Option<u32>,
    },
}

#[derive(Subcommand)]
enum TasksCmd {
    Available {
        #[arg(long)]
        limit: Option<u32>,
    },
}

#[derive(Subcommand)]
enum ProposalCmd {
    Create {
        #[arg(long)]
        file: PathBuf,
        #[arg(long, default_value = "external-agent")]
        actor: String,
        #[arg(long)]
        source: Option<String>,
    },
    List {
        #[arg(long)]
        status: Option<String>,
    },
    Preview {
        id: String,
    },
    Apply {
        id: String,
        #[arg(long)]
        approve: bool,
    },
    Reject {
        id: String,
    },
}

#[derive(Subcommand)]
enum WorkspaceCmd {
    List,
    Create {
        #[arg(long)]
        name: String,
        #[arg(long, default_value = "manual")]
        mode: String,
    },
    Place {
        #[arg(long)]
        workspace_id: String,
        #[arg(long)]
        file: PathBuf,
    },
}

fn print_json<T: Serialize>(value: &T) {
    println!(
        "{}",
        serde_json::to_string_pretty(value).unwrap_or_else(|_| "{}".to_string())
    );
}

fn fail(err: ApiError) -> ! {
    eprintln!(
        "{}",
        serde_json::to_string(&err).unwrap_or_else(|_| format!("{{\"message\":\"{}\"}}", err.message))
    );
    std::process::exit(1);
}

fn run_cli(cli: Cli) -> Result<(), DomainError> {
    let vault_path = cli
        .vault
        .or_else(|| std::env::var_os("NEI_VAULT").map(PathBuf::from))
        .ok_or_else(|| {
            DomainError::Validation("--vault <path> (or NEI_VAULT env var) is required".to_string())
        })?;
    let vault = Vault::open_existing(&vault_path)?;

    match cli.command {
        Commands::McpStdio => {
            let stdin = io::stdin();
            let stdout = io::stdout();
            mcp::run_mcp_stdio(&vault, stdin.lock(), stdout.lock())?;
            Ok(())
        }
        Commands::Entity { action } => match action {
            EntityCmd::Search { query, limit } => {
                let res = search::search_vault(
                    &vault,
                    SearchInput {
                        query,
                        limit,
                        ..Default::default()
                    },
                )?;
                print_json(&res);
                Ok(())
            }
            EntityCmd::Get { id } => {
                let res = entity::get_entity(&vault, &id)?;
                print_json(&res);
                Ok(())
            }
            EntityCmd::List {
                entity_type,
                status,
                limit,
            } => {
                let types = entity_type
                    .map(|t| EntityType::parse(&t).map(|parsed| vec![parsed]))
                    .transpose()?;
                let statuses = status.map(|s| vec![s]);
                let res = entity::list_entities(
                    &vault,
                    EntityFilter {
                        types,
                        statuses,
                        limit,
                        ..Default::default()
                    },
                )?;
                print_json(&res);
                Ok(())
            }
        },
        Commands::Graph { action } => match action {
            GraphCmd::Query { root, depth, limit } => {
                let res = graph::query_graph(
                    &vault,
                    GraphQueryInput {
                        root_id: root,
                        depth,
                        limit,
                        ..Default::default()
                    },
                    Utc::now(),
                )?;
                print_json(&res);
                Ok(())
            }
        },
        Commands::Tasks { action } => match action {
            TasksCmd::Available { limit } => {
                let res = task_engine::list_available_tasks(
                    &vault,
                    EntityFilter {
                        limit,
                        ..Default::default()
                    },
                    Utc::now(),
                )?;
                print_json(&res);
                Ok(())
            }
        },
        Commands::Today { local_date } => {
            let res = today::get_today_summary(&vault, Utc::now(), local_date.as_deref())?;
            print_json(&res);
            Ok(())
        }
        Commands::Proposal { action } => match action {
            ProposalCmd::Create {
                file,
                actor,
                source,
            } => {
                let raw = fs::read_to_string(&file)?;
                let ops: Vec<ProposalOperation> = serde_json::from_str(&raw)?;
                let res = proposal::create_proposal(&vault, &actor, source.as_deref(), ops)?;
                print_json(&res);
                Ok(())
            }
            ProposalCmd::List { status } => {
                let res = proposal::list_proposals(&vault, status.as_deref())?;
                print_json(&res);
                Ok(())
            }
            ProposalCmd::Preview { id } => {
                let res = proposal::preview_proposal(&vault, &id)?;
                print_json(&res);
                Ok(())
            }
            ProposalCmd::Apply { id, approve } => {
                if !approve {
                    return Err(DomainError::Forbidden(
                        "explicit --approve flag or desktop UI approval is required to apply proposals"
                            .to_string(),
                    ));
                }
                let res = proposal::apply_proposal(
                    &vault,
                    &id,
                    None,
                    &Actor {
                        actor_type: "user".to_string(),
                        actor_id: "cli-approved".to_string(),
                    },
                )?;
                print_json(&res);
                Ok(())
            }
            ProposalCmd::Reject { id } => {
                let res = proposal::reject_proposal(&vault, &id, &Actor::user())?;
                print_json(&res);
                Ok(())
            }
        },
        Commands::Workspace { action } => match action {
            WorkspaceCmd::List => {
                let res = workspace::list_workspaces(&vault)?;
                print_json(&res);
                Ok(())
            }
            WorkspaceCmd::Create { name, mode } => {
                let res = workspace::create_workspace(
                    &vault,
                    CreateWorkspaceInput {
                        name,
                        mode,
                        root_entity_id: None,
                        query_json: None,
                        viewport_json: None,
                    },
                    &Actor::user(),
                )?;
                print_json(&res);
                Ok(())
            }
            WorkspaceCmd::Place { workspace_id, file } => {
                let raw = fs::read_to_string(&file)?;
                let positions: Vec<CanvasPositionInput> = serde_json::from_str(&raw)?;
                let res = workspace::save_canvas_positions(
                    &vault,
                    &workspace_id,
                    positions,
                    &Actor::user(),
                )?;
                print_json(&res);
                Ok(())
            }
        },
    }
}

fn main() {
    let cli = Cli::parse();
    if let Err(err) = run_cli(cli) {
        let api_err = ApiError {
            code: err.code(),
            message: err.to_string(),
        };
        if api_err.code == ErrorCode::Forbidden {
            fail(api_err);
        }
        fail(api_err);
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn cli_links_core() {
        assert!(!nei_core::core_version().is_empty());
    }
}
