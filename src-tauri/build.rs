use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::Path;

fn main() {
    // Read from .env and then .env.local if they exist
    let env_files = ["../.env", "../.env.local"];
    for file_path in &env_files {
        let env_path = Path::new(file_path);
        if env_path.exists() {
            if let Ok(file) = File::open(env_path) {
                let reader = BufReader::new(file);
                for line in reader.lines() {
                    if let Ok(line) = line {
                        let parts: Vec<&str> = line.splitn(2, '=').collect();
                        if parts.len() == 2 {
                            let key = parts[0].trim();
                            let value = parts[1].trim();
                            if key == "GOOGLE_CLIENT_ID" || key == "GOOGLE_CLIENT_SECRET" {
                                println!("cargo:rustc-env={}={}", key, value);
                            }
                        }
                    }
                }
            }
        }
    }
    
    println!("cargo:rerun-if-env-changed=GOOGLE_CLIENT_ID");
    println!("cargo:rerun-if-env-changed=GOOGLE_CLIENT_SECRET");
    println!("cargo:rerun-if-file-changed=../.env");
    println!("cargo:rerun-if-file-changed=../.env.local");
    tauri_build::build()
}
